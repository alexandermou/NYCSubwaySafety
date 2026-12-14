"""Stage verified monthly data. Never persist NYPD location groups."""
import calendar
import csv
import json
import math
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlencode

sys.path.insert(0, str(Path(__file__).resolve().parent))
import refresh

MTA = "https://data.ny.gov"
STOPS = "39hk-dx4f"
RIDES = "ak4z-sape"
BORO = {"M": "MANHATTAN", "Bx": "BRONX", "Bk": "BROOKLYN", "Q": "QUEENS", "SI": "STATEN ISLAND"}


def query(host, source, fields, **params):
    args = {"select": fields, "limit": 50000, **params}
    rows = refresh.read(f"{host}/resource/{source}.json?" +
                        urlencode({"$" + k: v for k, v in args.items()}))
    if not rows or len(rows) >= args["limit"]:
        raise ValueError(f"{source} empty or possibly truncated")
    return rows


def point(lat, lon):
    y, x = float(lat), float(lon)
    if not (40 < y < 41 and -75 < x < -73):
        raise ValueError("Coordinates outside NYC area")
    return math.radians(y), math.radians(x)


def norm(name):
    return " ".join(name.upper().split())


def station_index(rows):
    index = defaultdict(set)
    ids = set()
    for r in rows:
        sid, cid = r["gtfs_stop_id"], r["complex_id"]
        name = norm(r["stop_name"])
        if not name or not cid or not r["daytime_routes"].strip() or sid in ids:
            raise ValueError("Incomplete or duplicate station")
        ids.add(sid)
        index[BORO[r["borough"]], name].add((cid, point(r["gtfs_latitude"], r["gtfs_longitude"])))
    return index


def match(index, row):
    if not row.get("latitude") or not row.get("longitude"):
        return None
    try:
        y, x = point(row["latitude"], row["longitude"])
    except ValueError:
        return None  # invalid police coordinates cannot establish a match
    key = norm(row.get("boro_nm", "")), norm(row.get("station_name", ""))
    # Diagnostic only. Collapse multiple stops in a transfer complex.
    candidates = {cid for cid, (a, b) in index.get(key, ())
                  if 6371000 * math.hypot(y-a, (x-b)*math.cos((a+y)/2)) <= 100}
    return candidates.pop() if len(candidates) == 1 else None


def ridership(rows, today):
    entries = {}
    months = Counter()
    for r in rows:
        m = r["month"][:7]
        key = m, r["station_complex_id"]
        value = Decimal(r["ridership"])
        n = int(value)
        if n != value:
            raise ValueError("Fractional ridership")
        if key in entries or n < 0 or not key[1]:
            raise ValueError("Invalid or duplicate station entries")
        if m < today.isoformat()[:7]:
            entries[key] = n
            months[m] += n
    if not months:
        raise ValueError("No complete ridership months")
    for i, m in enumerate(sorted(months)):
        if m != f"{2024+i//12}-{i%12+1:02d}" or months[m] <= 0:
            raise ValueError(f"Missing or empty MTA month near {m}")
    return entries


def mta(today):
    stamps = {}
    data = []
    for source, fields, params in [
        (STOPS, "gtfs_stop_id,station_id,complex_id,stop_name,borough,daytime_routes,gtfs_latitude,gtfs_longitude", {}),
        (RIDES, "month,station_complex_id,ridership",
         {"where": "month >= '2024-01-01T00:00:00'", "order": "month,station_complex_id"}),
    ]:
        meta = refresh.read(f"{MTA}/api/views/{source}.json")
        if set(fields.split(",")) - {c["fieldName"] for c in meta["columns"]}:
            raise ValueError(f"{source} schema changed")
        stamps[source] = datetime.fromtimestamp(meta["rowsUpdatedAt"], timezone.utc).isoformat()
        rows = query(MTA, source, fields, **params)
        print(f"::notice::{source} rows={len(rows)}", flush=True)
        count = query(MTA, source, "count(*) as n",
                      **{k: v for k, v in params.items() if k == "where"})
        if int(count[0]["n"]) != len(rows):
            raise ValueError(f"{source} row count mismatch")
        data.append(rows)
    return station_index(data[0]), ridership(data[1], today), stamps, data[0]



def canonical(name):
    """Expand common spelling variants for screening only."""
    aliases = {"STREET": "ST", "AVENUE": "AV", "AVE": "AV", "BOULEVARD": "BLVD",
               "ROAD": "RD", "PARKWAY": "PKWY", "SQUARE": "SQ", "PLACE": "PL",
               "EAST": "E", "WEST": "W", "NORTH": "N", "SOUTH": "S"}
    name = re.sub(r"\b(\d+)(ST|ND|RD|TH)\b", r"\1", norm(name))
    return tuple(aliases.get(t, t) for t in re.findall("[A-Z0-9]+", name))


def diagnose(index, row, stats, n, pairs=None):
    """Count complaints, not groups. Never emit names or coordinates."""
    name = norm(row.get("station_name") or "")
    borough = norm(row.get("boro_nm") or "")
    named = name not in {"", "(NULL)", "NULL", "UNKNOWN", "N/A", "NONE", "(NONE)"}
    stats["total"] += n
    stats["nonblank"] += n * bool(name)
    stats["named"] += n * named
    stats["borough"] += n * (borough in BORO.values())
    try:
        y, x = point(row.get("latitude"), row.get("longitude"))
    except (TypeError, ValueError):
        stats["invalid_point"] += n
        return
    stats["point"] += n
    stats["both"] += n * named
    if not named:
        stats["no_name"] += n
        return
    if borough not in BORO.values():
        stats["no_borough"] += n
        return
    near, exact, variants = set(), set(), set()
    tokens = canonical(name)
    for (b, label), stops in index.items():
        if b != borough:
            continue
        for cid, (a, z) in stops:
            if 6371000 * math.hypot(y-a, (x-z)*math.cos((a+y)/2)) <= 100:
                near.add(cid)
                if label == name:
                    exact.add(cid)
                if tokens and canonical(label) == tokens:
                    variants.add(cid)
    if pairs is not None:
        candidate = next(iter(variants)) if len(near) == len(variants) == 1 else None
        pairs[borough, name][candidate] += n
    stats["one_near"] += n * (len(near) == 1)
    stats["multiple_near"] += n * (len(near) > 1)
    stats["normalized"] += n * (len(variants) == 1)
    stats["unique_near_and_normalized"] += n * (len(near) == len(variants) == 1)
    if len(exact) == 1:
        reason = "strict"
    elif exact:
        reason = "ambiguous"
    elif (borough, name) in index:
        reason = "exact_too_far"
    elif near:
        reason = "different_name_nearby"
    else:
        reason = "different_name_no_nearby"
    stats[reason] += n


def coverage(locations, totals, index, entries):
    stats = Counter()
    pairs = defaultdict(Counter)
    result = []
    for m, total in totals.items():
        last = datetime.fromisoformat(m + "-01").date()
        last = last.replace(day=calendar.monthrange(last.year, last.month)[1])
        groups = next(rows for end, rows in locations if end >= last
                      and any(r["period"][:7] == m for r in rows))
        seen = set()
        counted = matched = paired = 0
        for row in groups:
            if row["period"][:7] != m:
                continue
            key = tuple(row.get(k) for k in ("station_name", "boro_nm", "latitude", "longitude"))
            n = int(row["n"])
            if key in seen or n <= 0:
                raise ValueError("Duplicate or invalid location group")
            seen.add(key)
            counted += n
            diagnose(index, row, stats, n, pairs)
            cid = match(index, row)
            if cid:
                matched += n
                if entries.get((m, cid), 0) > 0:
                    paired += n
        if counted != total:
            raise ValueError(f"Location counts disagree for {m}")
        result.append((m, matched, total - matched, total, paired))
    if not sum(r[1] for r in result) or not sum(r[4] for r in result):
        raise ValueError("No station or ridership matches")
    consistent = [sum(group.values()) for group in pairs.values()
                  if len(group) == 1 and None not in group]
    stats.update(eligible_pairs=len(pairs), consistent_pairs=len(consistent),
                 consistent_reports=sum(consistent))
    if stats["strict"] != sum(r[1] for r in result):
        raise ValueError("Station diagnostic disagrees with strict matches")
    if __name__ == "__main__":
        print("::notice::Station screen", json.dumps(stats, sort_keys=True))
    return result


def write(path, fields, rows):
    with path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.writer(f, lineterminator="\n")
        writer.writerow(fields.split())
        writer.writerows(rows)


def build(stage, previous):
    index, entries, stamps, stops = mta(datetime.now(timezone.utc).date())
    latest = max(m for m, cid in entries)
    if latest < previous.get("ridership_latest_month", ""):
        raise ValueError("Regressing ridership")
    locations = []
    refresh.refresh(stage, locations)
    with (stage / "monthly.csv").open() as f:
        totals = {r["month"]: int(r["major_complaints"]) for r in csv.DictReader(f)}
    rows = coverage(locations, totals, index, entries)
    print(f"::notice::Audit across {len(rows)} months: {sum(r[1] for r in rows)} candidate matches of {sum(r[3] for r in rows)} complaints")
    write(stage / "matching_audit.csv", "month matched unmatched system_total with_entries", rows)
    write(stage / "station_entries.csv", "month complex_id entries",
          ((m, cid, n) for (m, cid), n in sorted(entries.items())))
    fields = "gtfs_stop_id station_id complex_id stop_name borough daytime_routes gtfs_latitude gtfs_longitude"
    write(stage / "mta_stops.csv", fields,
          ([r[k] for k in fields.split()] for r in sorted(stops, key=lambda r: r["gtfs_stop_id"])))
    return dict(ridership_latest_month=latest, mta_updated_at=stamps)


FILES = ("monthly.csv", "matching_audit.csv", "station_entries.csv", "mta_stops.csv")


def check_history(folder, stage):
    for name, keys in (("station_entries.csv", ("month", "complex_id")),
                       ("mta_stops.csv", ("gtfs_stop_id",))):
        def keys_in(path):
            with path.open(encoding="utf-8") as f:
                return {tuple(row[k] for k in keys) for row in csv.DictReader(f)}
        if (folder / name).exists() and keys_in(folder / name) - keys_in(stage / name):
            raise ValueError(f"Previously published keys disappeared from {name}")


def run(folder):
    info = folder / "freshness.json"
    previous = json.loads(info.read_text()) if info.exists() else {}
    with TemporaryDirectory() as tmp:
        stage = Path(tmp)
        staged = stage / info.name
        if previous:
            staged.write_text(json.dumps(previous))
        try:
            extra = build(stage, previous)
            check_history(folder, stage)
            meta = json.loads(staged.read_text())
            unchanged = (folder / "monthly.csv").exists() and (
                (folder / "monthly.csv").read_bytes() == (stage / "monthly.csv").read_bytes())
            meta.update(extra, last_success_at=meta["checked_at"], last_attempt_at=meta["checked_at"],
                        status="no_change" if unchanged else "ok")
        except Exception as exc:
            if previous:
                previous.update(status="failed", last_attempt_at=datetime.now(timezone.utc).isoformat(),
                                last_success_at=previous["checked_at"])
                info.write_text(json.dumps(previous, indent=2) + "\n")
            trace = exc.__traceback__
            while trace.tb_next:
                trace = trace.tb_next
            print(f"::error::Check failed in {trace.tb_frame.f_code.co_name} line {trace.tb_lineno} ({type(exc).__name__})")
            raise
        for name in FILES:
            (folder / name).write_bytes((stage / name).read_bytes())
        info.write_text(json.dumps(meta, indent=2) + "\n")
        print(f"::notice::Verified through {meta['latest_month']}, entries through {meta['ridership_latest_month']}")


if __name__ == "__main__":
    run(Path(sys.argv[1]))
