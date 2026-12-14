"""Build a public, aggregate-only NYPD report-month series."""
import calendar
import csv
import json
import sys
import time
from http.client import IncompleteRead
from urllib.error import HTTPError, URLError
from datetime import date, datetime, timezone
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen

HOST = "https://data.cityofnewyork.us"
SOURCES = ("qgea-i56i", "5uac-w243")
CODES = (101, 104, 105, 106, 107, 109, 110)


def read(url):
    for attempt in range(3):
        try:
            with urlopen(url, timeout=90) as response:
                return json.load(response)
        except (URLError, TimeoutError, ConnectionError, IncompleteRead, json.JSONDecodeError) as exc:
            if isinstance(exc, HTTPError) and exc.code not in {408, 429, 500, 502, 503, 504}:
                raise
            if attempt == 2:
                raise
            time.sleep(3 * 2 ** attempt)


def fetch(source, locations=None):
    meta = read(f"{HOST}/api/views/{source}.json")
    types = {c["fieldName"]: c["dataTypeName"] for c in meta["columns"]}
    codes = ",".join(str(n) if types["ky_cd"] == "number" else f"'{n}'" for n in CODES)

    def query(**params):
        return read(f"{HOST}/resource/{source}.json?" +
                    urlencode({"$" + k: v for k, v in params.items()}))

    last = query(select="max(rpt_dt) as last")[0]["last"]
    where = ("rpt_dt >= '2024-01-01T00:00:00' AND "
             f"juris_desc='N.Y. TRANSIT POLICE' AND ky_cd IN ({codes})")
    rows = query(select="date_trunc_ym(rpt_dt) as period, count(distinct cmplnt_num) as n",
                 where=where, group="date_trunc_ym(rpt_dt)", order="period")
    if locations is not None:
        fields = "station_name,boro_nm,latitude,longitude"
        groups = query(select=f"date_trunc_ym(rpt_dt) as period,{fields},count(distinct cmplnt_num) as n",
                       group=f"date_trunc_ym(rpt_dt),{fields}", where=where, limit=50000)
        if not groups or len(groups) >= 50000:
            raise ValueError("Empty or truncated NYPD location data")
        print(f"::notice::{source} received {len(groups)} aggregate groups")
        locations.append((date.fromisoformat(last[:10]), groups))
    stamp = datetime.fromtimestamp(meta["rowsUpdatedAt"], timezone.utc)
    return date.fromisoformat(last[:10]), rows, stamp


def combine(snapshots, today, previous=""):
    totals = {}
    for end, rows, _ in snapshots:
        if end > today or not rows:
            raise ValueError("Invalid coverage or empty response")
        seen = set()
        for row in rows:
            day = date.fromisoformat(row["period"][:10])
            month = day.isoformat()[:7]
            count = int(row["n"])
            if month in seen or day > end or count <= 0 or day.day != 1:
                raise ValueError(f"Unexpected aggregate for {month}")
            seen.add(month)
            last = day.replace(day=calendar.monthrange(day.year, day.month)[1])
            if last <= end and last < today:
                # Historic data takes priority over an overlapping YTD snapshot.
                totals.setdefault(month, count)
    months = sorted(totals)
    if not months or months[-1] < previous:
        raise ValueError("Missing or regressing coverage")
    for i, month in enumerate(months):
        if month != f"{2024 + i // 12}-{1 + i % 12:02d}":
            raise ValueError(f"Gap before {month}")
    return [(m, totals[m]) for m in months]


def refresh(folder, locations=None):
    now = datetime.now(timezone.utc)
    info = folder / "freshness.json"
    previous = json.loads(info.read_text())["latest_month"] if info.exists() else ""
    snapshots = [fetch(source, locations) for source in SOURCES]
    series = combine(snapshots, now.date(), previous)
    with (folder / "monthly.csv").open("w", newline="") as out:
        writer = csv.writer(out, lineterminator="\n")
        writer.writerow(["month", "major_complaints"])
        writer.writerows(series)
    metadata = dict(checked_at=now.isoformat(), latest_month=series[-1][0],
                    source_updated_at=max(s[2] for s in snapshots).isoformat())
    info.write_text(json.dumps(metadata, indent=2) + "\n")
    print(metadata)


if __name__ == "__main__":
    refresh(Path(sys.argv[1]))
