"""Stage verified monthly data. Never persist NYPD location groups."""
import csv
import json
import math
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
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
        sid, cid = r["station_id"], r["complex_id"]
        name = norm(r["stop_name"])
        if not name or not cid or not r["daytime_routes"].strip() or sid in ids:
            raise ValueError("Incomplete or duplicate station")
        ids.add(sid)
        index[BORO[r["borough"]], name].add((cid, point(r["gtfs_latitude"], r["gtfs_longitude"])))
    return index


def match(index, row):
    if not row.get("latitude") or not row.get("longitude"):
        return None
    y, x = point(row["latitude"], row["longitude"])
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
        n = int(r["ridership"])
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
        (STOPS, "station_id,complex_id,stop_name,borough,daytime_routes,gtfs_latitude,gtfs_longitude", {}),
        (RIDES, "month,station_complex_id,ridership",
         {"where": "month >= '2024-01-01T00:00:00'", "order": "month,station_complex_id"}),
    ]:
        meta = refresh.read(f"{MTA}/api/views/{source}.json")
        if set(fields.split(",")) - {c["fieldName"] for c in meta["columns"]}:
            raise ValueError(f"{source} schema changed")
        stamps[source] = datetime.fromtimestamp(meta["rowsUpdatedAt"], timezone.utc).isoformat()
        rows = query(MTA, source, fields, **params)
        print(f"::notice::{source} rows={len(rows)} sample={rows[0]}", flush=True)
        data.append(rows)
    return station_index(data[0]), ridership(data[1], today), stamps


if __name__ == "__main__":
    mta(datetime.now(timezone.utc).date())
