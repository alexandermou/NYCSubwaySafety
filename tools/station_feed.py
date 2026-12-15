"""Publish station-level complaint counts for the explorer (issues #9, #10).

Writes into OUT_DIR:
  stations.csv            complex_id,name,borough,lat,lon,routes
  station_complaints.csv  month,complex_id,offense,complaints   (0 = none matched to that complex)
  station_coverage.csv    month,matched,unmatched,system_total
  system_offenses.csv     month,offense,complaints   (all Transit Police complaints, matched or not)

Transit Police major felonies by report month since 2024-01, historic data first and
the current-year source only after the historic data ends. Each report location is
assigned with the reviewed crosswalk rule in crosswalk_screen.py. Unmatched reports are
counted in coverage, never added to a station. No police coordinates are written.

    python3 -IB tools/station_feed.py OUT_DIR
"""
import calendar
import csv
import math
import sys
from collections import Counter
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import refresh  # noqa: E402
from crosswalk_screen import complexes, make_matcher, overrides, NYPD  # noqa: E402
from pipeline import MTA, query  # noqa: E402

OFFENSES = {101: "murder", 104: "rape", 105: "robbery", 106: "felony_assault",
            107: "burglary", 109: "grand_larceny", 110: "grand_larceny_auto"}
START = "2024-01-01T00:00:00"
HOURLY = {2024: "wujg-7c2s"}  # MTA Subway Hourly Ridership 2020-2024; later years below
HOURLY_NOW = "5wq4-mkjj"     # 2025 onward


def groups():
    hist, cur = refresh.SOURCES
    hist_last = query(NYPD, hist, "max(rpt_dt) as last")[0]["last"]
    cur_last = query(NYPD, cur, "max(rpt_dt) as last")[0]["last"]
    out = []
    for source, lo, op in ((hist, START, ">="), (cur, hist_last, ">")):
        meta = refresh.read(f"{NYPD}/api/views/{source}.json")
        types = {c["fieldName"]: c["dataTypeName"] for c in meta["columns"]}
        codes = ",".join(str(k) if types["ky_cd"] == "number" else f"'{k}'" for k in OFFENSES)
        where = (f"rpt_dt {op} '{lo}' AND juris_desc='N.Y. TRANSIT POLICE' AND ky_cd IN ({codes})")
        out += query(NYPD, source,
                     "date_trunc_ym(rpt_dt) as m,ky_cd,station_name,boro_nm,latitude,longitude,"
                     "count(distinct cmplnt_num) as n",
                     where=where, group="m,ky_cd,station_name,boro_nm,latitude,longitude")
    return out, max(hist_last, cur_last)[:10]


def complete_months(last_day):
    """Months from 2024-01 whose last day is on or before the source's latest report date."""
    y, m = 2024, 1
    last = date.fromisoformat(last_day)
    while True:
        end = date(y, m, calendar.monthrange(y, m)[1])
        if end > last:
            return
        yield f"{y}-{m:02d}"
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)


def build(rows, last_day, cx, assign):
    months = list(complete_months(last_day))
    keep = set(months)
    counts, cov = Counter(), {m: Counter() for m in months}
    for g in rows:
        month = g["m"][:7]
        if month not in keep:
            continue
        offense = OFFENSES[int(float(g["ky_cd"]))]
        n = int(g["n"])
        name = " ".join((g.get("station_name") or "").upper().split())
        boro = " ".join((g.get("boro_nm") or "").upper().split())
        cid, why, _, _ = assign(boro, name, g.get("latitude"), g.get("longitude"))
        cov[month]["system_total"] += n
        if cid is None:
            cov[month]["unmatched"] += n
            continue
        cov[month]["matched"] += n
        counts[month, cid, offense] += n
        counts[month, cid, "all_major"] += n
    ids = sorted(cx, key=lambda c: (len(c), c))
    complaints = [(m, cid, o, counts[m, cid, o]) for m in months for cid in ids
                  for o in ["all_major"] + sorted(OFFENSES.values())]
    coverage = [(m, cov[m]["matched"], cov[m]["unmatched"], cov[m]["system_total"]) for m in months]
    for m, a, u, t in coverage:
        if a + u != t:
            raise ValueError(f"Coverage does not add up in {m}")
    return complaints, coverage


def system_offenses(rows, last_day):
    """All Transit Police major felony complaints by complete report month and offense, whether or
    not they match a station (murders and rapes never do). Zeros are written explicitly."""
    months = list(complete_months(last_day))
    keep, c = set(months), Counter()
    for g in rows:
        month = g["m"][:7]
        if month in keep:
            n = int(g["n"])
            c[month, OFFENSES[int(float(g["ky_cd"]))]] += n
            c[month, "all_major"] += n
    return [(m, o, c[m, o]) for m in months for o in ["all_major"] + sorted(OFFENSES.values())]


def reconcile(coverage, monthly, tolerance=0.01):
    """Months where system_total differs from monthly.csv (same filter, by report month)
    by more than the tolerance, or is missing there. Months after the last month in
    monthly.csv are skipped (it may not be refreshed yet). Returns (month, ours, theirs)."""
    bad = []
    last = max(monthly, default="")
    for m, _, _, t in coverage:
        if m > last:
            continue
        other = monthly.get(m)
        if other is None or abs(t - other) > tolerance * other:
            bad.append((m, t, other))
    return bad


def month_end(month):
    y, m = int(month[:4]), int(month[5:7])
    return f"{y + m // 12}-{m % 12 + 1:02d}"


def entries(months, cx):
    """Subway entries per complex and month, one query per month to keep requests small."""
    ids = sorted(cx, key=lambda c: (len(c), c))
    out = []
    for month in months:
        source = HOURLY.get(int(month[:4]), HOURLY_NOW)
        where = (f"transit_mode='subway' AND transit_timestamp >= '{month}-01T00:00:00' "
                 f"AND transit_timestamp < '{month_end(month)}-01T00:00:00'")
        rows = query(MTA, source, "station_complex_id,sum(ridership) as e", where=where, group="station_complex_id")
        got = {str(r["station_complex_id"]).strip(): round(float(r["e"])) for r in rows if r.get("e")}
        total = sum(got.get(c, 0) for c in ids)
        if total < 50_000_000:
            raise ValueError(f"Subway entries for {month} look incomplete: {total}")
        out += [(month, c, got.get(c, "")) for c in ids]
    return out


def stations(cx):
    for cid in sorted(cx, key=lambda c: (len(c), c)):
        c = cx[cid]
        lat = sum(math.degrees(p[0]) for p in c["pts"]) / len(c["pts"])
        lon = sum(math.degrees(p[1]) for p in c["pts"]) / len(c["pts"])
        yield cid, " / ".join(sorted(c["names"])), c["borough"].title(), f"{lat:.5f}", f"{lon:.5f}", " ".join(sorted(c["routes"]))


def write(path, header, rows):
    with open(path, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(header)
        w.writerows(rows)


def main(out):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    cx = complexes()
    _, assign = make_matcher(cx, overrides())
    rows, last_day = groups()
    complaints, coverage = build(rows, last_day, cx, assign)
    if not coverage:
        raise ValueError("No complete months")
    write(out / "stations.csv", ["complex_id", "name", "borough", "lat", "lon", "routes"], stations(cx))
    write(out / "station_complaints.csv", ["month", "complex_id", "offense", "complaints"], complaints)
    write(out / "station_coverage.csv", ["month", "matched", "unmatched", "system_total"], coverage)
    sysoff = system_offenses(rows, last_day)
    if any(o == "all_major" and n != dict(((r[0], r[3]) for r in coverage))[m] for m, o, n in sysoff):
        raise ValueError("system_offenses all_major does not match station_coverage system_total")
    write(out / "system_offenses.csv", ["month", "offense", "complaints"], sysoff)
    ent = entries([r[0] for r in coverage], cx)
    # station_entries.csv belongs to the subway data job (refresh.yml / pipeline.py). Writing it here
    # too made that job's history check fail on 2026-12-15, so this feed only uses the entries.
    a = sum(r[1] for r in coverage)
    t = sum(r[3] for r in coverage)
    print(f"::notice::Station feed {coverage[0][0]}..{coverage[-1][0]}: {a}/{t} complaints matched ({a / t:.1%}), "
          f"{len(cx)} complexes; entries {sum(e for _, _, e in ent if e != ''):,}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "public")
