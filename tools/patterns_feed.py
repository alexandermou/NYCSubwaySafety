"""Publish complaint time patterns for site/patterns.html (issue #24).

Writes into OUT_DIR, for one or more full calendar years of occurrences (default: the
latest full year):
  time_patterns.csv     offense,weekday,hour,complaints   weekday 1=Mon..7=Sun, all 168 slots
  month_patterns.csv    offense,year,month,complaints
  entries_patterns.csv  weekday,hour,entries   SUM of subway entries in that slot, same years
  month_entries.csv     year,month,entries
  patterns_meta.json    start, end, missing_time per offense, midnight_check, generated_at

Complaints: Transit Police, by NYPD's earliest possible occurrence date and time
(cmplnt_fr_dt, cmplnt_fr_tm), from the historic source plus later reports in the current-year
source. Entries: MTA Subway Hourly Ridership (5wq4-mkjj, from 2025). Aggregates only.

    python3 -IB tools/patterns_feed.py OUT_DIR [YEAR ...]
"""
import csv
import json
import sys
from collections import Counter
from datetime import date, datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import refresh  # noqa: E402
from pipeline import MTA, query  # noqa: E402

NYPD = "https://data.cityofnewyork.us"
HOURLY = "5wq4-mkjj"
MAJOR = {101: "murder", 104: "rape", 105: "robbery", 106: "felony_assault",
         107: "burglary", 109: "grand_larceny", 110: "grand_larceny_auto"}
TOS = 343  # theft of services, kept separate and never added to major felonies
OFFENSES = ["major_felony"] + sorted(MAJOR.values()) + ["theft_of_services"]


def complaints(years):
    hist, cur = refresh.SOURCES
    hist_last = query(NYPD, hist, "max(rpt_dt) as last")[0]["last"]
    lo, hi = f"{min(years)}-01-01T00:00:00", f"{max(years) + 1}-01-01T00:00:00"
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


def build(rows, years):
    slots, months, missing = Counter(), Counter(), Counter()
    for r in rows:
        d = datetime.fromisoformat(r["cmplnt_fr_dt"][:10]).date()
        if d.year not in years:
            continue
        n, h = int(r["n"]), hour_of(r.get("cmplnt_fr_tm"))
        for o in offenses_for(int(float(r["ky_cd"]))):
            months[o, d.year, d.month] += n
            if h is None:
                missing[o] += n
            else:
                slots[o, d.isoweekday(), h] += n
    time_rows = [(o, wd, h, slots[o, wd, h]) for o in OFFENSES for wd in range(1, 8) for h in range(24)]
    month_rows = [(o, y, m, months[o, y, m]) for o in OFFENSES for y in sorted(years) for m in range(1, 13)]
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


def entries(years):
    """Subway entries by weekday-hour and by month. One query per month keeps each
    request small: a whole-year group-by on the hourly dataset can time out."""
    slots, mon = Counter(), {}
    for y in sorted(years):
        for m in range(1, 13):
            lo = f"{y}-{m:02d}-01T00:00:00"
            hi = f"{y + m // 12}-{m % 12 + 1:02d}-01T00:00:00"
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
    if len(mon) != 12 * len(years) or min(mon.values()) <= 0:
        raise ValueError("Monthly entries are incomplete")
    return ([(wd, h, slots[wd, h]) for wd in range(1, 8) for h in range(24)],
            [(y, m, mon[y, m]) for y in sorted(years) for m in range(1, 13)])


def write(path, header, rows):
    with open(path, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(header)
        w.writerows(rows)


def main(out, years):
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    time_rows, month_rows, missing, flags = build(complaints(years), set(years))
    slot_e, month_e = entries(years)
    write(out / "time_patterns.csv", ["offense", "weekday", "hour", "complaints"], time_rows)
    write(out / "month_patterns.csv", ["offense", "year", "month", "complaints"], month_rows)
    write(out / "entries_patterns.csv", ["weekday", "hour", "entries"], slot_e)
    write(out / "month_entries.csv", ["year", "month", "entries"], month_e)
    meta = {"start": f"{min(years)}-01-01", "end": f"{max(years)}-12-31",
            "missing_time": {o: missing[o] for o in OFFENSES},
            "midnight_check": "flagged: " + ", ".join(flags) if flags else "ok",
            "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
    (out / "patterns_meta.json").write_text(json.dumps(meta, indent=2))
    total = sum(n for o, _, _, n in time_rows if o == "major_felony")
    print(f"::notice::Patterns {min(years)}-{max(years)}: {total} major felony complaints with a time, "
          f"missing {missing['major_felony']}, midnight check {meta['midnight_check']}, "
          f"entries {sum(e for *_, e in month_e):,}")


if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else "public"
    # Wait until March before switching to a newly finished year, so late reports can arrive.
    today = date.today()
    yrs = [int(y) for y in sys.argv[2:]] or [today.year - (1 if today.month >= 3 else 2)]
    if min(yrs) < 2025:
        sys.exit("Hourly ridership (5wq4-mkjj) starts in 2025")
    main(out, yrs)
