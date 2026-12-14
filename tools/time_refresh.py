"""Aggregate NYC occurrence starts for a fixed, completed calendar year."""
import csv
from concurrent.futures import ThreadPoolExecutor
import json
import sys
from collections import Counter
from datetime import date, time, datetime, timezone, timedelta
from pathlib import Path
from decimal import Decimal

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pipeline import query, MTA
from refresh import HOST, read

OFFENSE = {101: "murder", 104: "rape", 105: "robbery", 106: "felony_assault",
           107: "burglary", 109: "grand_larceny", 110: "grand_larceny_auto",
           343: "theft_of_services"}
YEAR = 2025
SOURCE = "qgea-i56i"


def window(field):
    return f"{field} >= '{YEAR}-01-01T00:00:00' AND {field} < '{YEAR+1}-01-01T00:00:00'"


def bins(day, hour):
    if day.year != YEAR:
        raise ValueError("Outside analysis period")
    yield "month", day.month
    yield "weekday", day.isoweekday()
    if hour is not None:
        yield "hour", hour
        yield "weekday_hour", (day.isoweekday()-1)*24 + hour


def aggregate(rows):
    counts = Counter()
    totals = Counter()
    missing = Counter()
    for row in rows:
        code, n = int(row["ky_cd"]), int(row["n"])
        day = date.fromisoformat(row["cmplnt_fr_dt"][:10])
        try:
            raw = row.get("cmplnt_fr_tm") or ""
            hour = None if raw.startswith("24") else time.fromisoformat(raw).hour
        except ValueError:
            hour = None
        for group in [OFFENSE[code]] + (["major_felony"] if code != 343 else []):
            totals[group] += n
            if hour is None:
                missing[group] += n
            for dim, key in bins(day, hour):
                counts[group, dim, key] += n
    return counts, totals, missing


def complaints():
    meta = read(f"{HOST}/api/views/{SOURCE}.json")
    types = {c["fieldName"]: c["dataTypeName"] for c in meta["columns"]}
    codes = ",".join(str(c) if types["ky_cd"] == "number" else f"'{c}'" for c in OFFENSE)
    where = (window("cmplnt_fr_dt") + " AND juris_desc='N.Y. TRANSIT POLICE' "
             f"AND ky_cd IN ({codes})")
    fields = "ky_cd,cmplnt_fr_dt,cmplnt_fr_tm"
    rows = query(HOST, SOURCE, fields + ",count(distinct cmplnt_num) as n",
                 where=where, group=fields)
    counts, totals, missing = aggregate(rows)
    check = query(HOST, SOURCE, "count(distinct cmplnt_num) as n", where=where)
    if totals["major_felony"] + totals["theft_of_services"] != int(check[0]["n"]):
        raise ValueError("Occurrence groups disagree with distinct complaints")
    print("::notice::Totals", dict(totals), "unknown hour", dict(missing))
    return counts


DIMS = {"hour": range(24), "weekday": range(1, 8), "month": range(1, 13),
        "weekday_hour": range(168)}


def entries():
    counts = Counter()
    def month_rows(m):
        start = date(YEAR, m, 1)
        end = (start + timedelta(days=32)).replace(day=1)
        return query(MTA, "5wq4-mkjj", "transit_timestamp,sum(ridership) as n",
                     where=f"transit_timestamp >= '{start}T00:00:00' AND "
                           f"transit_timestamp < '{end}T00:00:00' AND lower(transit_mode)='subway'",
                     group="transit_timestamp")

    with ThreadPoolExecutor(max_workers=3) as pool:
        rows = [r for month in pool.map(month_rows, range(1, 13)) for r in month]
    for row in rows:
        value = Decimal(row["n"])
        if value != int(value):
            raise ValueError("Fractional entry total")
        row["n"] = int(value)
    print("::notice::Hours", len(rows), "entries", sum(int(r["n"]) for r in rows))
    seen = set()
    for r in rows:
        stamp = r["transit_timestamp"]
        day = date.fromisoformat(stamp[:10])
        hour = int(stamp[11:13])
        if (day, hour) in seen or int(r["n"]) <= 0:
            raise ValueError("Invalid MTA coverage")
        seen.add((day, hour))
        for key in bins(day, hour):
            counts[key] += int(r["n"])
    expected = {(date(YEAR, 1, 1) + timedelta(days=i), h) for i in range(365) for h in range(24)}
    # March 9 skipped 02:00 in New York. Fall 01:00 is one local label.
    if seen != expected - {(date(2025, 3, 9), 2)}:
        print("::notice::hour gaps", sorted(expected - seen)[:10])
        raise ValueError("Incomplete MTA local hours")
    return counts


def report(group, counts):
    data = {d: [counts[d, k] if group == "entries" else counts[group, d, k]
                for k in keys] for d, keys in DIMS.items()}
    return data


GROUPS = ("major_felony", "robbery", "felony_assault", "grand_larceny", "theft_of_services")


def validate_series(data):
    for group, series in data.items():
        for dim, keys in DIMS.items():
            if len(series[dim]) != len(keys) or any(n < 0 for n in series[dim]):
                raise ValueError("Incomplete or invalid bins")
        grid = series["weekday_hour"]
        if any(sum(grid[h::24]) != series["hour"][h] for h in range(24)):
            raise ValueError("Inconsistent hour totals")
        if sum(series["month"]) != sum(series["weekday"]) or sum(grid) > sum(series["month"]):
            raise ValueError("Inconsistent totals")
        if group == "entries" and (min(grid) <= 0 or sum(grid) != sum(series["month"])):
            raise ValueError("Incomplete entries")
    for dim, keys in DIMS.items():
        for i in range(len(keys)):
            if data["major_felony"][dim][i] != sum(data[g][dim][i] for c, g in OFFENSE.items() if c != 343):
                raise ValueError("Offenses disagree")


def write_series(folder, data, stamp):
    validate_series(data)
    def write(name, columns, rows):
        with (folder / name).open("w", newline="") as f:
            writer = csv.writer(f, lineterminator="\n")
            writer.writerow(columns.split())
            writer.writerows(rows)

    write("time_patterns.csv", "offense weekday hour complaints",
          ((g, i//24+1, i%24, n) for g in GROUPS for i, n in enumerate(data[g]["weekday_hour"])))
    write("month_patterns.csv", "offense year month complaints",
          ((g, YEAR, i, n) for g in GROUPS for i, n in enumerate(data[g]["month"], 1)))
    if "entries" in data:
        write("entries_patterns.csv", "weekday hour entries",
              ((i//24+1, i%24, n) for i, n in enumerate(data["entries"]["weekday_hour"])))
        write("month_entries.csv", "year month entries",
              ((YEAR, i, n) for i, n in enumerate(data["entries"]["month"], 1)))
    missing = {g: sum(data[g]["month"]) - sum(data[g]["hour"]) for g in GROUPS}
    flags = {}
    for group in GROUPS:
        hours = data[group]["hour"]
        flags[group] = [h for h in (0, 12) if hours[h] >= 10 and hours[h] > hours[h-1]+hours[h+1]]
    meta = dict(start=f"{YEAR}-01-01", end=f"{YEAR}-12-31", generated_at=stamp,
                missing_time=missing, midnight_check="flagged" if any(flags.values()) else "ok",
                flagged_hours=flags, has_entries="entries" in data)
    (folder / "patterns_meta.json").write_text(json.dumps(meta, indent=2) + "\n")


if __name__ == "__main__":
    counts = complaints()
    data = {g: report(g, counts) for g in ("major_felony", *OFFENSE.values())}
    try:
        data["entries"] = report("entries", entries())
    except Exception as exc:
        print("::error::MTA query", type(exc).__name__, getattr(exc, "code", ""), str(exc)[:100])
        raise
    print("::notice::SERIES entries", json.dumps(data["entries"], separators=(",", ":")))
    write_series(Path(sys.argv[1]), data, datetime.now(timezone.utc).isoformat())
