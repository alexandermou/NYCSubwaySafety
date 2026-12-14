"""Write SYNTHETIC station data for testing site/explorer.html locally.

Usage: python3 -I tools/make_explorer_fixture.py OUT_DIR [--entries-lag N]
The output is made-up test data. Never publish it or copy it into site/.
--entries-lag N leaves ridership blank for the last N months, to test lagging MTA data.
It covers ties, shared stations, unknown months (complex 105) and missing ridership (110, 111).
"""
import csv, random, sys
from pathlib import Path

out = Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
lag = int(sys.argv[sys.argv.index("--entries-lag") + 1]) if "--entries-lag" in sys.argv else 0
random.seed(7)
pool = "1 2 3 4 5 6 7 A C E B D F M G J Z L N Q R W".split()
stations = []
for i in range(1, 61):
    routes = sorted(set(random.sample(pool, random.choice([1, 1, 1, 2, 2, 3, 4]))))
    stations.append(dict(complex_id=str(100 + i), name=f"Test Station {i:02d}",
                         borough=random.choice(["Manhattan", "Brooklyn", "Queens", "Bronx"]),
                         lat=f"{random.uniform(40.58, 40.88):.5f}", lon=f"{random.uniform(-74.02, -73.80):.5f}",
                         routes=" ".join(routes)))
with open(out / "stations.csv", "w", newline="") as f:
    w = csv.DictWriter(f, fieldnames=list(stations[0]), lineterminator="\n"); w.writeheader(); w.writerows(stations)

months = [f"{2024 + i // 12}-{1 + i % 12:02d}" for i in range(24)]
offenses = ["murder", "rape", "robbery", "felony_assault", "burglary", "grand_larceny", "grand_larceny_auto"]
weights = [.002, .003, .2, .25, .01, .5, 0]
with open(out / "station_complaints.csv", "w", newline="") as f, open(out / "station_entries.csv", "w", newline="") as g:
    w = csv.writer(f, lineterminator="\n"); w.writerow(["month", "complex_id", "offense", "complaints"])
    e = csv.writer(g, lineterminator="\n"); e.writerow(["month", "complex_id", "entries"])
    for s in stations:
        base, ent = random.choice([0.2, 0.5, 1, 2, 4, 8]), random.randint(30000, 3000000)
        for m in months:
            unknown = s["complex_id"] == "105" and m.startswith("2025-0")
            parts = [0] * 7
            for _ in range(max(0, int(random.gauss(base, base ** .5)))):
                parts[random.choices(range(7), weights)[0]] += 1
            w.writerow([m, s["complex_id"], "all_major", "" if unknown else sum(parts)])
            for o, n in zip(offenses, parts):
                w.writerow([m, s["complex_id"], o, "" if unknown else n])
            r = int(ent * random.uniform(.9, 1.1))
            e.writerow([m, s["complex_id"], "" if s["complex_id"] in ("110", "111") or m in months[len(months) - lag:] else r])
with open(out / "station_coverage.csv", "w", newline="") as f:
    w = csv.writer(f, lineterminator="\n"); w.writerow(["month", "matched", "unmatched", "system_total"])
    for m in months:
        w.writerow([m, 150, 30, 180])
print("Synthetic fixture written to", out)
