"""Build review-only explorer CSVs from normalized, aggregate source extracts."""
import csv
import math
import sys
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path

OFFENSES = ("murder", "rape", "robbery", "felony_assault", "burglary",
            "grand_larceny", "grand_larceny_auto")
FIELDS = "complex_id name borough lat lon routes"


def key(row):
    return tuple(" ".join(row[k].upper().split()) for k in ("borough", "name"))


def point(row):
    lat, lon = map(float, (row["lat"], row["lon"]))
    if not (40 < lat < 41 and -75 < lon < -73):
        raise ValueError("Invalid NYC coordinates")
    return math.radians(lat), math.radians(lon)


def distance(a, b):
    lat, lon = a
    y, x = b
    return 6371000 * math.hypot(lat - y, (lon - x) * math.cos((lat + y) / 2))


def unique(rows, fields, value):
    result = {}
    for row in rows:
        k = tuple(row[f] for f in fields)
        if k in result or not all(k):
            raise ValueError(f"Missing or duplicate key {k}")
        n = row[value]
        if n and not n.isdecimal():
            raise ValueError(f"Invalid {value}")
        result[k] = int(n) if n else ""
    return result


def build(folder, out, radius):
    def read(name):
        with (folder / (name + ".csv")).open(newline="", encoding="utf-8") as f:
            return list(csv.DictReader(f))

    if not math.isfinite(radius) or radius <= 0:
        raise ValueError("Supply a positive review radius in metres")
    stations = {}
    index = defaultdict(list)
    for row in read("complexes"):
        cid = row["complex_id"]
        if not cid or cid in stations or not all(key(row)) or not row["routes"].split():
            raise ValueError("Invalid complex")
        row["routes"] = " ".join(dict.fromkeys(row["routes"].split()))
        stations[cid] = row
        index[key(row)].append((cid, point(row)))

    totals = unique(read("monthly"), ["month"], "major_complaints")
    entries = unique(read("entries"), ["month", "complex_id"], "entries")
    if not stations or not totals or any(cid not in stations for m, cid in entries):
        raise ValueError("Missing inputs or unknown ridership complex")
    for (m,), total in totals.items():
        if not total or date.fromisoformat(m + "-01") >= date.today().replace(day=1):
            raise ValueError("Expected complete report months and positive totals")

    counts, seen, reasons = Counter(), Counter(), Counter()
    raw = read("groups")
    for row in raw:
        for field in ("name", "borough", "lat", "lon"):
            if not row[field].strip():
                row[field] = "-"
    groups = unique(raw, ["month", "offense", "borough", "name", "lat", "lon"],
                    "complaints")
    for (m, offense, borough, name, lat, lon), n in groups.items():
        if (m,) not in totals or offense not in OFFENSES or not n:
            raise ValueError("Unexpected complaint group")
        seen[m] += n
        row = dict(name=name, borough=borough, lat=lat, lon=lon)
        if "-" in (borough, name, lat, lon):
            reasons[m, "missing"] += n
            continue
        location = point(row)
        candidates = [cid for cid, p in index[key(row)] if distance(location, p) <= radius]
        if len(candidates) == 1:
            counts[m, candidates[0], offense] += n
        else:
            reasons[m, "ambiguous" if candidates else "no_match"] += n

    complaints, rides, coverage = [], [], []
    for (m,), total in sorted(totals.items()):
        if seen[m] != total:
            raise ValueError(f"Groups disagree with system total for {m}")
        matched = 0
        for cid in sorted(stations):
            parts = [counts[m, cid, o] for o in OFFENSES]
            matched += sum(parts)
            complaints.append((m, cid, "all_major", sum(parts)))
            complaints.extend((m, cid, o, n) for o, n in zip(OFFENSES, parts))
            rides.append((m, cid, entries.get((m, cid), "")))
        coverage.append((m, matched, total - matched, total))

    out.mkdir(parents=True, exist_ok=False)
    for name, fields, rows in [
        ("stations", FIELDS, ([r[k] for k in FIELDS.split()] for r in stations.values())),
        ("station_complaints", "month complex_id offense complaints", complaints),
        ("station_entries", "month complex_id entries", rides),
        ("station_coverage", "month matched unmatched system_total", coverage),
    ]:
        with (out / (name + ".csv")).open("w", newline="", encoding="utf-8") as f:
            writer = csv.writer(f, lineterminator="\n")
            writer.writerow(fields.split())
            writer.writerows(rows)
    return reasons


if __name__ == "__main__":
    print(build(Path(sys.argv[1]), Path(sys.argv[2]), float(sys.argv[3])))
