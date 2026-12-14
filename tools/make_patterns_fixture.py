"""Write SYNTHETIC pattern files for local testing of site/patterns.html. Not real data.

Usage: python3 -I tools/make_patterns_fixture.py OUT_DIR [--no-entries] [--one-year]
Contract (issue #24): time_patterns.csv offense,weekday(1=Mon..7),hour,complaints;
month_patterns.csv offense,year,month,complaints; patterns_meta.json;
optional entries_patterns.csv weekday,hour,entries (total over the period).
"""
import csv, json, math, pathlib, random, sys

args = sys.argv[1:]
if not args:
    sys.exit(__doc__)
out = pathlib.Path(args[0]); out.mkdir(parents=True, exist_ok=True)
rnd = random.Random(24)
years = [2025] if "--one-year" in args else [2023, 2024, 2025]
scale = len(years) / 3
totals = {"robbery": 1250, "felony_assault": 1500, "grand_larceny": 3400, "rape": 40,
          "murder": 20, "burglary": 30, "grand_larceny_auto": 10, "theft_of_services": 26000}
def shape(o, d, h):
    rush = math.exp(-((h - 8) / 1.6) ** 2) + math.exp(-((h - 17.5) / 2) ** 2)
    night = math.exp(-((h - 3) / 1.8) ** 2) * (1.6 if d >= 5 else 0.8)
    base = .25 + rush * (.4 if o == "grand_larceny" else 1) + night * (2 if o == "grand_larceny" else .5)
    return base * (0.75 if d == 7 else 1.0)
rows, months = [], []
for o, t in totals.items():
    w = [shape(o, d, h) for d in range(1, 8) for h in range(24)]
    s = sum(w)
    for i, x in enumerate(w):
        rows.append([o, i // 24 + 1, i % 24, max(0, round(t * scale * x / s * rnd.uniform(.8, 1.2)))])
    for y in years:
        for m in range(1, 13):
            months.append([o, y, m, max(0, round(t / 36 * (1 + .15 * math.sin(m / 2)) * rnd.uniform(.85, 1.15)))])
mf = {}
for r in rows:
    if r[0] not in ("theft_of_services",):
        mf[(r[1], r[2])] = mf.get((r[1], r[2]), 0) + r[3]
rows += [["major_felony", d, h, n] for (d, h), n in sorted(mf.items())]
mm = {}
for r in months:
    if r[0] != "theft_of_services":
        mm[(r[1], r[2])] = mm.get((r[1], r[2]), 0) + r[3]
months += [["major_felony", y, m, n] for (y, m), n in sorted(mm.items())]
def write(name, head, data):
    with open(out / name, "w", newline="") as f:
        w = csv.writer(f); w.writerow(head); w.writerows(data)
write("time_patterns.csv", ["offense", "weekday", "hour", "complaints"], rows)
write("month_patterns.csv", ["offense", "year", "month", "complaints"], months)
if "--no-entries" not in args:
    ent = [[d, h, round(156 * 1e6 * (0.05 + shape("x", d, h)) * (0.6 if d >= 6 else 1) / 3)] for d in range(1, 8) for h in range(24)]
    write("entries_patterns.csv", ["weekday", "hour", "entries"], ent)
    write("month_entries.csv", ["year", "month", "entries"], [[y, m, round(1.2e9 / 12 * rnd.uniform(.9, 1.1))] for y in years for m in range(1, 13)])
else:
    (out / "entries_patterns.csv").unlink(missing_ok=True)
    (out / "month_entries.csv").unlink(missing_ok=True)
json.dump({"start": f"{years[0]}-01-01", "end": "2025-12-31", "missing_time": {o: rnd.randint(0, 9) for o in list(totals) + ["major_felony"]},
           "midnight_check": "ok", "synthetic": True}, open(out / "patterns_meta.json", "w"), indent=2)
print("wrote synthetic pattern files to", out)
