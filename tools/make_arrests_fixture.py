"""Write a SYNTHETIC transit_arrests_monthly.csv for local testing of the arrests chart.

Not real data. Usage: python3 -I tools/make_arrests_fixture.py OUT_DIR [--through YYYY-MM] [--suppress N]
Contract (issue #12): month,level,group,arrests. level is F, M, V or other;
group is fare_evasion, major_felony or other; arrests is blank when suppressed (<5).
"""
import csv, json, pathlib, random, sys

args = sys.argv[1:]
if not args:
    sys.exit(__doc__)
out = pathlib.Path(args[0]); out.mkdir(parents=True, exist_ok=True)
through = args[args.index("--through") + 1] if "--through" in args else "2026-10"
suppress = int(args[args.index("--suppress") + 1]) if "--suppress" in args else 3
ty, tm = map(int, through.split("-"))
rnd = random.Random(12)
rows = []
for y in range(2019, ty + 1):
    for m in range(1, 13):
        if (y, m) > (ty, tm):
            break
        scale = 0.35 if y == 2020 else 1 + 0.08 * (y - 2021)
        fare = 0 if y < 2022 else 350 * (y - 2021)
        cells = [("F", "major_felony", 120), ("F", "other", 140), ("M", "major_felony", 25),
                 ("M", "other", 1100), ("V", "other", 260), ("other", "other", 6),
                 ("M", "fare_evasion", fare), ("V", "fare_evasion", fare // 40)]
        for level, group, base in cells:
            n = max(0, round(base * scale * rnd.uniform(.85, 1.15)))
            rows.append([f"{y}-{m:02d}", level, group, n])
for r in rnd.sample([r for r in rows if r[1] == "other"], suppress):
    r[3] = ""
with open(out / "transit_arrests_monthly.csv", "w", newline="") as f:
    w = csv.writer(f); w.writerow(["month", "level", "group", "arrests"]); w.writerows(rows)
fresh = out / "freshness.json"
info = json.loads(fresh.read_text()) if fresh.exists() else {}
info["arrests_through"] = through
fresh.write_text(json.dumps(info, indent=2))
print("wrote", len(rows), "synthetic rows through", through)
