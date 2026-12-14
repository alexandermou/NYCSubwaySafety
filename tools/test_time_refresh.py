import unittest
from datetime import date

import time_refresh as t


class TimingTests(unittest.TestCase):
    def test_start_time_and_unknown(self):
        row = dict(ky_cd="105", cmplnt_fr_dt="2025-01-05T00:00:00",
                   cmplnt_fr_tm="00:00:00", rpt_dt="2025-02-04", n="2")
        counts, totals, missing = t.aggregate([
            row, dict(row, cmplnt_fr_tm="24:00:00", n="1"),
            dict(row, ky_cd="343", cmplnt_fr_tm="23:59:59", n="12")])
        self.assertEqual(totals["major_felony"], 3)
        self.assertEqual(missing["major_felony"], 1)
        self.assertEqual(counts["robbery", "month", 1], 3)
        self.assertEqual(counts["major_felony", "weekday", 7], 3)
        self.assertEqual(counts["major_felony", "hour", 0], 2)
        self.assertEqual(counts["theft_of_services", "weekday_hour", 167], 12)

    def test_period(self):
        with self.assertRaises(ValueError):
            list(t.bins(date(2024, 12, 31), 23))

    def test_snapshot(self):
        import csv
        import json
        site = t.Path(__file__).resolve().parents[1] / "site"
        meta = json.loads((site / "patterns_meta.json").read_text())

        def read(name):
            with (site / name).open() as f:
                return list(csv.DictReader(f))

        grid = read("time_patterns.csv")
        months = read("month_patterns.csv")
        self.assertEqual(len(grid), len(t.GROUPS)*168)
        self.assertEqual(len(months), len(t.GROUPS)*12)
        for group in t.GROUPS:
            rows = [r for r in grid if r["offense"] == group]
            monthly = [r for r in months if r["offense"] == group]
            self.assertEqual([(int(r["weekday"]), int(r["hour"])) for r in rows],
                             [(i//24+1, i%24) for i in range(168)])
            self.assertEqual([int(r["month"]) for r in monthly], list(range(1, 13)))
            self.assertEqual(sum(int(r["complaints"]) for r in rows) + meta["missing_time"][group],
                             sum(int(r["complaints"]) for r in monthly))
        if meta["has_entries"]:
            hours = read("entries_patterns.csv")
            months = read("month_entries.csv")
            self.assertEqual((len(hours), len(months)), (168, 12))
            self.assertTrue(all(int(r["entries"]) > 0 for r in hours + months))
            self.assertEqual(sum(int(r["entries"]) for r in hours),
                             sum(int(r["entries"]) for r in months))
