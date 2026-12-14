"""Aggregate NYC occurrence starts for a fixed, completed calendar year."""
import csv
import json
import sys
from collections import Counter
from datetime import date, time
from pathlib import Path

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
            hour = time.fromisoformat(row.get("cmplnt_fr_tm") or "").hour
        except ValueError:
            hour = None
        for group in [OFFENSE[code]] + (["all_major"] if code != 343 else []):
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
    if totals["all_major"] + totals["theft_of_services"] != int(check[0]["n"]):
        raise ValueError("Occurrence groups disagree with distinct complaints")
    print("::notice::Totals", dict(totals), "unknown hour", dict(missing))
    return counts


DIMS = {"hour": range(24), "weekday": range(1, 8), "month": range(1, 13),
        "weekday_hour": range(168)}


def entries():
    counts = Counter()
    rows = query(MTA, "5wq4-mkjj", "transit_timestamp,sum(ridership) as n",
                 where=window("transit_timestamp") + " AND lower(transit_mode)='subway'",
                 group="transit_timestamp")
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
    return counts


def report(group, counts):
    data = {d: [counts[d, k] if group == "entries" else counts[group, d, k]
                for k in keys] for d, keys in DIMS.items()}
    print("::notice::SERIES", group, json.dumps(data, separators=(",", ":")))


if __name__ == "__main__":
    counts = complaints()
    for group in ["all_major", *OFFENSE.values()]:
        report(group, counts)
    report("entries", entries())
