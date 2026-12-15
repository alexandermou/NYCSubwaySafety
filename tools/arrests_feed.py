"""Publish monthly NYPD Transit arrests for the arrests chart (issue #12, aggregate only).

Writes OUT_DIR/transit_arrests_monthly.csv: month,level,group,arrests
  level  F, M, V or other (law_cat_cd)
  group  fare_evasion  theft-of-services proxy (theft of services, unauthorized sale of transit service)
         major_felony  the seven major felony offense descriptions
         other
  arrests is blank when under 5 (small cells withheld); the chart counts and discloses them.

Transit jurisdiction only (jurisdiction_code 1). Historic 8h9b-rp9u from 2016 up to the day before the
current-year source uip8-fykc begins; complete months only. No person-level fields are read
beyond what each aggregate needs, and none are written.

    python3 -IB tools/arrests_feed.py OUT_DIR
"""
import calendar
import csv
import sys
from collections import Counter
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pipeline import query  # noqa: E402

HOST = "https://data.cityofnewyork.us"
HISTORIC, CURRENT = "8h9b-rp9u", "uip8-fykc"
START = "2016-01-01"
SMALL = 5
MAJOR = {"MURDER & NON-NEGL. MANSLAUGHTER", "RAPE", "ROBBERY", "FELONY ASSAULT", "BURGLARY",
         "GRAND LARCENY", "GRAND LARCENY OF MOTOR VEHICLE"}


def level_of(code):
    code = (code or "").strip().upper()
    return code if code in {"F", "M", "V"} else "other"


FARE_WHERE = "(pd_desc like 'THEFT OF SERVICES%' OR pd_desc like 'UNAUTH. SALE OF TRANS%')"


def fetch():
    """Two aggregate queries per source keep row counts small: by offense description,
    and the fare-evasion proxy by itself (it sits inside a non-major offense description)."""
    cur_first = query(HOST, CURRENT, "min(arrest_date) as first")[0]["first"][:10]
    cur_last = query(HOST, CURRENT, "max(arrest_date) as last")[0]["last"][:10]
    rows = []
    # jurisdiction_code is text in the historic set and a number in the current-year set.
    for source, code, span in ((HISTORIC, "'1'", f"arrest_date >= '{START}' AND arrest_date < '{cur_first}'"),
                               (CURRENT, "1", f"arrest_date >= '{cur_first}'")):
        base = f"jurisdiction_code={code} AND {span}"
        for r in query(HOST, source, "date_trunc_ym(arrest_date) as m,law_cat_cd,ofns_desc,count(*) as n",
                       where=base, group="m,law_cat_cd,ofns_desc"):
            rows.append(dict(r, kind="all"))
        for r in query(HOST, source, "date_trunc_ym(arrest_date) as m,law_cat_cd,count(*) as n",
                       where=f"{base} AND {FARE_WHERE}", group="m,law_cat_cd"):
            rows.append(dict(r, kind="fare"))
    return rows, cur_last


def complete(month, last_day):
    y, m = map(int, month.split("-"))
    return date(y, m, calendar.monthrange(y, m)[1]) <= date.fromisoformat(last_day)


def build(rows, last_day):
    """rows: kind=all (by offense description) and kind=fare (fare proxy only).
    other = all non-major arrests minus the fare proxy at the same month and level."""
    cells = Counter()
    for r in rows:
        month = r["m"][:7]
        if not complete(month, last_day):
            continue
        level, n = level_of(r.get("law_cat_cd")), int(r["n"])
        if r["kind"] == "fare":
            cells[month, level, "fare_evasion"] += n
            cells[month, level, "other"] -= n
        elif (r.get("ofns_desc") or "").upper().strip() in MAJOR:
            cells[month, level, "major_felony"] += n
        else:
            cells[month, level, "other"] += n
    if any(v < 0 for v in cells.values()):
        raise ValueError("Fare-evasion proxy exceeds non-major arrests")
    months = sorted({k[0] for k in cells})
    out = []
    for m in months:
        for level in ("F", "M", "V", "other"):
            for grp in ("major_felony", "fare_evasion", "other"):
                n = cells[m, level, grp]
                if n == 0:
                    continue
                out.append((m, level, grp, n if n >= SMALL else ""))
    return out


def main(folder):
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    rows, last_day = fetch()
    out = build(rows, last_day)
    if not out:
        raise ValueError("No arrest rows")
    with open(folder / "transit_arrests_monthly.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["month", "level", "group", "arrests"])
        w.writerows(out)
    by_year = Counter()
    for m, _, _, n in out:
        by_year[m[:4]] += n or 0
    print(f"::notice::Transit arrests {out[0][0]}..{out[-1][0]} (through {last_day}); " +
          ", ".join(f"{y}: {n}" for y, n in sorted(by_year.items())[-3:]))


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "public")
