"""Check that every published feed has moved with time (Alex, 2026-12-15: "our site has to move").

Reads the published data folder (a gh-pages checkout) and fails if:
  - the subway data check (refresh.yml) hasn't run in MAX_CHECK_DAYS,
  - the latest complaint month is older than MAX_MONTH_LAG_DAYS (NYPD publishes the current
    year quarterly, so the latest complete month is normally 1 to 5 months back),
  - any page's feed ends on a different month than monthly.csv (home, explorer, summary,
    time patterns), or ridership/arrests lag it by more than MAX_SIDE_LAG months.
Every page computes its "last 12 months" from these files, so if they agree and are recent,
the periods on every page are current.

    python3 -IB tools/freshness_check.py PUBLISHED_DIR [TODAY YYYY-MM-DD]
"""
import csv
import json
import sys
from datetime import date, datetime, timezone
from pathlib import Path

MAX_CHECK_DAYS = 9
MAX_MONTH_LAG_DAYS = 190
MAX_SIDE_LAG = 3  # months: ridership and arrests may trail complaints a little


def last_month(path, col="month", need=None):
    best = None
    with open(path, newline="") as f:
        for r in csv.DictReader(f):
            if need and not (r.get(need) or "").strip():
                continue
            m = r[col][:7]
            best = m if best is None or m > best else best
    return best


def month_index(m):
    y, mm = int(m[:4]), int(m[5:7])
    return y * 12 + mm - 1


def month_end(m):
    y, mm = int(m[:4]), int(m[5:7])
    ny, nm = (y + 1, 1) if mm == 12 else (y, mm + 1)
    return date.fromordinal(date(ny, nm, 1).toordinal() - 1)


def check(folder, today):
    d = Path(folder)
    problems, seen = [], {}
    fresh = json.loads((d / "freshness.json").read_text())
    stamp = fresh.get("checked_at") or fresh.get("verified_at")
    if stamp:
        age = (today - datetime.fromisoformat(stamp.replace("Z", "+00:00")).date()).days
        if age > MAX_CHECK_DAYS:
            problems.append(f"The subway data check last ran {age} days ago ({stamp[:10]}).")
    else:
        problems.append("freshness.json has no check time.")

    base = last_month(d / "monthly.csv", need="major_complaints")
    seen["monthly.csv (home page)"] = base
    lag = (today - month_end(base)).days
    if lag > MAX_MONTH_LAG_DAYS:
        problems.append(f"The latest complaint month is {base}, {lag} days ago. NYPD may not have published the latest quarter.")

    same = {
        "system_offenses.csv (home page)": last_month(d / "system_offenses.csv"),
        "station_complaints.csv (explorer, summary)": last_month(d / "station_complaints.csv"),
        "station_coverage.csv (explorer, summary)": last_month(d / "station_coverage.csv"),
    }
    meta = d / "patterns_meta.json"
    if meta.exists():
        same["patterns_meta.json (time patterns)"] = json.loads(meta.read_text()).get("end", "")[:7]
    for name, m in same.items():
        seen[name] = m
        if m != base:
            problems.append(f"{name} ends {m}, but complaints run to {base}.")

    side = {"station_entries.csv (ridership)": d / "station_entries.csv",
            "transit_arrests_monthly.csv (arrests)": d / "transit_arrests_monthly.csv"}
    for name, path in side.items():
        if not path.exists():
            problems.append(f"{name} is missing.")
            continue
        m = last_month(path, need="entries" if "entries" in path.name else "arrests")
        seen[name] = m
        if m is None or month_index(base) - month_index(m) > MAX_SIDE_LAG:
            problems.append(f"{name} ends {m}, more than {MAX_SIDE_LAG} months before {base}.")
    return seen, problems


def main():
    folder = sys.argv[1] if len(sys.argv) > 1 else "public"
    today = date.fromisoformat(sys.argv[2]) if len(sys.argv) > 2 else datetime.now(timezone.utc).date()
    seen, problems = check(folder, today)
    for name, m in seen.items():
        print(f"{name}: latest month {m}")
    for p in problems:
        print(f"::error::{p}")
    if problems:
        sys.exit(1)
    print("::notice::All feeds end on the same recent month; every page's period is current.")


if __name__ == "__main__":
    main()
