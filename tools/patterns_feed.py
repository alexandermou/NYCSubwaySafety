"""Publish complaint time patterns for site/patterns.html (issue #24).

Writes into OUT_DIR, for a window of whole months of occurrences (default: the latest 12
complete months, the same window as the home page and the summary):
  time_patterns.csv     offense,weekday,hour,complaints   weekday 1=Mon..7=Sun, all 168 slots
  month_patterns.csv    offense,year,month,complaints
  entries_patterns.csv  weekday,hour,entries   SUM of subway entries in that slot, same months
  month_entries.csv     year,month,entries
  patterns_meta.json    start, end, missing_time per offense, midnight_check, station_match, generated_at
  station_patterns.csv        complex_id,offense,weekday,hour,complaints   non-zero cells only
  station_month_patterns.csv  complex_id,offense,year,month,complaints     non-zero cells only
  station_hour_entries.csv    complex_id,weekday,hour,entries   SUM over the window, for station rates
Station files cover major felonies matched to a station complex with the same crosswalk as the
station explorer (murder and rape complaints carry no station in the public data).

Complaints: Transit Police, by NYPD's earliest possible occurrence date and time
(cmplnt_fr_dt, cmplnt_fr_tm), from the historic source plus later reports in the current-year
source. Entries: MTA Subway Hourly Ridership (5wq4-mkjj, from 2025). Aggregates only.

    python3 -IB tools/patterns_feed.py OUT_DIR [LAST_MONTH YYYY-MM]

A month is complete once the NYPD sources have reports dated after its last day.
"""
import csv
import json
import sys
from collections import Counter
from urllib.parse import urlencode
from datetime import date, datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import refresh  # noqa: E402
from pipeline import MTA, query  # noqa: E402
from crosswalk_screen import complexes, make_matcher, overrides  # noqa: E402

NYPD = "https://data.cityofnewyork.us"
HOURLY = "5wq4-mkjj"
MAJOR = {101: "murder", 104: "rape", 105: "robbery", 106: "felony_assault",
         107: "burglary", 109: "grand_larceny", 110: "grand_larceny_auto"}
TOS = 343  # theft of services, kept separate and never added to major felonies
OFFENSES = ["major_felony"] + sorted(MAJOR.values()) + ["theft_of_services"]


def window(last, n=12):
    """The n months ending with (year, month) last, oldest first."""
    y, m = last
    out = []
    for _ in range(n):
        out.append((y, m))
        y, m = (y - 1, 12) if m == 1 else (y, m - 1)
    return out[::-1]


def next_month(y, m):
    return (y + 1, 1) if m == 12 else (y, m + 1)


def last_complete(last_report):
    """Latest month whose last day is on or before the latest report date."""
    d = date.fromisoformat(str(last_report)[:10])
    y, m = d.year, d.month
    ny, nm = next_month(y, m)
    if (date(ny, nm, 1) - d).days == 1:  # the report date is the month's last day
        return y, m
    return (y - 1, 12) if m == 1 else (y, m - 1)


def latest_report():
    hist, cur = refresh.SOURCES
    return max(query(NYPD, s, "max(rpt_dt) as last")[0]["last"] for s in (hist, cur))


def complaints(months):
    hist, cur = refresh.SOURCES
    hist_last = query(NYPD, hist, "max(rpt_dt) as last")[0]["last"]
    (y0, m0), (y1, m1) = months[0], next_month(*months[-1])
    lo, hi = f"{y0}-{m0:02d}-01T00:00:00", f"{y1}-{m1:02d}-01T00:00:00"
    rows = []
    for source, extra in ((hist, ""), (cur, f" AND rpt_dt > '{hist_last}'")):
        meta = refresh.read(f"{NYPD}/api/views/{source}.json")
        types = {c["fieldName"]: c["dataTypeName"] for c in meta["columns"]}
        codes = ",".join(str(k) if types["ky_cd"] == "number" else f"'{k}'" for k in list(MAJOR) + [TOS])
        rows += query(NYPD, source, "cmplnt_fr_dt,cmplnt_fr_tm,ky_cd,count(distinct cmplnt_num) as n",
                      where=(f"juris_desc='N.Y. TRANSIT POLICE' AND ky_cd IN ({codes}) AND "
                             f"cmplnt_fr_dt >= '{lo}' AND cmplnt_fr_dt < '{hi}'{extra}"),
                      group="cmplnt_fr_dt,cmplnt_fr_tm,ky_cd")
    return rows


def station_complaints(months):
    """Major felony complaints by occurrence date, time and reported station."""
    hist, cur = refresh.SOURCES
    hist_last = query(NYPD, hist, "max(rpt_dt) as last")[0]["last"]
    (y0, m0), (y1, m1) = months[0], next_month(*months[-1])
    lo, hi = f"{y0}-{m0:02d}-01T00:00:00", f"{y1}-{m1:02d}-01T00:00:00"
    rows = []
    for source, extra in ((hist, ""), (cur, f" AND rpt_dt > '{hist_last}'")):
        meta = refresh.read(f"{NYPD}/api/views/{source}.json")
        types = {c["fieldName"]: c["dataTypeName"] for c in meta["columns"]}
        codes = ",".join(str(k) if types["ky_cd"] == "number" else f"'{k}'" for k in MAJOR)
        rows += query(NYPD, source, "cmplnt_fr_dt,cmplnt_fr_tm,ky_cd,station_name,boro_nm,latitude,longitude,"
                      "count(distinct cmplnt_num) as n",
                      where=(f"juris_desc='N.Y. TRANSIT POLICE' AND ky_cd IN ({codes}) AND "
                             f"cmplnt_fr_dt >= '{lo}' AND cmplnt_fr_dt < '{hi}'{extra}"),
                      group="cmplnt_fr_dt,cmplnt_fr_tm,ky_cd,station_name,boro_nm,latitude,longitude")
    return rows


def build_stations(rows, period, assign):
    """Per-complex weekday-hour and month counts (non-zero only), and how many matched."""
    keep = set(period)
    slots, months, seen = Counter(), Counter(), Counter()
    for r in rows:
        d = datetime.fromisoformat(r["cmplnt_fr_dt"][:10]).date()
        if (d.year, d.month) not in keep:
            continue
        n = int(r["n"])
        name = " ".join((r.get("station_name") or "").upper().split())
        boro = " ".join((r.get("boro_nm") or "").upper().split())
        cid = assign(boro, name, r.get("latitude"), r.get("longitude"))[0] if name else None
        seen["total"] += n
        if cid is None:
            continue
        seen["matched"] += n
        h = hour_of(r.get("cmplnt_fr_tm"))
        for o in offenses_for(int(float(r["ky_cd"]))):
            months[cid, o, d.year, d.month] += n
            if h is not None:
                slots[cid, o, d.isoweekday(), h] += n
    order = lambda k: (len(k[0]), k[0]) + k[1:]  # noqa: E731
    time_rows = [k + (v,) for k, v in sorted(slots.items(), key=lambda kv: order(kv[0])) if v]
    month_rows = [k + (v,) for k, v in sorted(months.items(), key=lambda kv: order(kv[0])) if v]
    return time_rows, month_rows, seen


def offenses_for(code):
    if code == TOS:
        return ["theft_of_services"]
    return ["major_felony", MAJOR[code]]


def hour_of(t):
    try:
        h = int(str(t)[:2])
    except (TypeError, ValueError):
        return None
    return h if 0 <= h <= 23 and len(str(t)) >= 5 else None


def build(rows, period):
    period = sorted(period)
    keep = set(period)
    slots, months, missing = Counter(), Counter(), Counter()
    for r in rows:
        d = datetime.fromisoformat(r["cmplnt_fr_dt"][:10]).date()
        if (d.year, d.month) not in keep:
            continue
        n, h = int(r["n"]), hour_of(r.get("cmplnt_fr_tm"))
        for o in offenses_for(int(float(r["ky_cd"]))):
            months[o, d.year, d.month] += n
            if h is None:
                missing[o] += n
            else:
                slots[o, d.isoweekday(), h] += n
    time_rows = [(o, wd, h, slots[o, wd, h]) for o in OFFENSES for wd in range(1, 8) for h in range(24)]
    month_rows = [(o, y, m, months[o, y, m]) for o in OFFENSES for y, m in period]
    flags = []
    for o in OFFENSES:
        by_h = Counter()
        for (oo, _, h), n in slots.items():
            if oo == o:
                by_h[h] += n
        for h in (0, 12):
            nb = (by_h[(h - 1) % 24] + by_h[(h + 1) % 24]) / 2
            if by_h[h] >= 10 and by_h[h] > 2 * nb:
                flags.append(f"{o}:{h:02d}")
    return time_rows, month_rows, missing, flags


def entries(period):
    """Subway entries by weekday-hour and by month. One query per month keeps each
    request small: a whole-year group-by on the hourly dataset can time out."""
    slots, mon = Counter(), {}
    for y, m in sorted(period):
        lo = f"{y}-{m:02d}-01T00:00:00"
        hi = "{}-{:02d}-01T00:00:00".format(*next_month(y, m))
        where = f"transit_mode='subway' AND transit_timestamp >= '{lo}' AND transit_timestamp < '{hi}'"
        rows = query(MTA, HOURLY, "date_extract_dow(transit_timestamp) as dow,"
                     "date_extract_hh(transit_timestamp) as hh,sum(ridership) as e",
                     where=where, group="dow,hh")
        total = 0.0
        for r in rows:
            dow = int(r["dow"])  # Socrata: 0 = Sunday
            slots[7 if dow == 0 else dow, int(r["hh"])] += float(r["e"])
            total += float(r["e"])
        mon[y, m] = round(total)
    slots = {k: round(v) for k, v in slots.items()}
    if len(slots) != 168 or min(slots.values()) <= 0:
        raise ValueError("Hourly entries do not cover all 168 weekday-hour slots")
    if len(mon) != len(period) or min(mon.values()) < 50_000_000:
        raise ValueError("Monthly entries are incomplete")
    return ([(wd, h, slots[wd, h]) for wd in range(1, 8) for h in range(24)],
            [(y, m, mon[y, m]) for y, m in sorted(period)])


def station_hour_entries(period, page=50000):
    """Subway entries by station complex, weekday and hour, summed over the window. A month has
    about 71,000 complex-hour groups, more than one request returns, so each month is paged."""
    tot = Counter()
    for y, m in sorted(period):
        lo = f"{y}-{m:02d}-01T00:00:00"
        hi = "{}-{:02d}-01T00:00:00".format(*next_month(y, m))
        where = f"transit_mode='subway' AND transit_timestamp >= '{lo}' AND transit_timestamp < '{hi}'"
        offset = 0
        while True:
            rows = refresh.read(f"{MTA}/resource/{HOURLY}.json?" + urlencode({
                "$select": "station_complex_id,date_extract_dow(transit_timestamp) as dow,"
                           "date_extract_hh(transit_timestamp) as hh,sum(ridership) as e",
                "$where": where, "$group": "station_complex_id,dow,hh",
                "$order": "station_complex_id,dow,hh", "$limit": page, "$offset": offset}))
            for r in rows:
                dow = int(r["dow"])
                tot[str(r["station_complex_id"]), 7 if dow == 0 else dow, int(r["hh"])] += float(r["e"])
            if len(rows) < page:
                break
            offset += page
    if not tot:
        raise ValueError("No station-hour entries")
    order = lambda k: (len(k[0]), k[0], k[1], k[2])  # noqa: E731
    return [(c, wd, h, round(v)) for (c, wd, h), v in sorted(tot.items(), key=lambda kv: order(kv[0])) if round(v) > 0]


def write(path, header, rows):
    with open(path, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(header)
        w.writerows(rows)


def main(out, months):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    time_rows, month_rows, missing, flags = build(complaints(months), months)
    slot_e, month_e = entries(months)
    _, assign = make_matcher(complexes(), overrides())
    st_time, st_month, seen = build_stations(station_complaints(months), months, assign)
    write(out / "time_patterns.csv", ["offense", "weekday", "hour", "complaints"], time_rows)
    write(out / "month_patterns.csv", ["offense", "year", "month", "complaints"], month_rows)
    write(out / "entries_patterns.csv", ["weekday", "hour", "entries"], slot_e)
    write(out / "month_entries.csv", ["year", "month", "entries"], month_e)
    write(out / "station_patterns.csv", ["complex_id", "offense", "weekday", "hour", "complaints"], st_time)
    write(out / "station_month_patterns.csv", ["complex_id", "offense", "year", "month", "complaints"], st_month)
    st_ent = station_hour_entries(months)
    st_total = sum(e for *_, e in st_ent)
    sys_total = sum(e for *_, e in slot_e)
    if abs(st_total - sys_total) > 0.01 * sys_total:
        raise ValueError(f"Station-hour entries {st_total:,} differ from the system total {sys_total:,} by over 1%")
    write(out / "station_hour_entries.csv", ["complex_id", "weekday", "hour", "entries"], st_ent)
    (y0, m0), (y1, m1) = months[0], months[-1]
    end = date(*next_month(y1, m1), 1).toordinal() - 1
    meta = {"start": f"{y0}-{m0:02d}-01", "end": date.fromordinal(end).isoformat(), "months": len(months),
            "missing_time": {o: missing[o] for o in OFFENSES},
            "midnight_check": "flagged: " + ", ".join(flags) if flags else "ok",
            "station_match": {"matched": seen["matched"], "total": seen["total"]},
            "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
    (out / "patterns_meta.json").write_text(json.dumps(meta, indent=2))
    total = sum(n for o, _, _, n in time_rows if o == "major_felony")
    print(f"::notice::Patterns {meta['start']} to {meta['end']}: {total} major felony complaints with a time, "
          f"missing {missing['major_felony']}, midnight check {meta['midnight_check']}, "
          f"entries {sum(e for *_, e in month_e):,}")


if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else "public"
    if len(sys.argv) > 2:
        last = tuple(int(x) for x in sys.argv[2].split("-"))
    else:
        last = last_complete(latest_report())
    months = window(last)
    if months[0] < (2025, 1):
        sys.exit("Hourly ridership (5wq4-mkjj) starts in 2025")
    main(out, months)
