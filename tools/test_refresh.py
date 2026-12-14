import csv
import unittest
from datetime import date
from pathlib import Path

from refresh import combine


def snapshot(end, *months):
    return date.fromisoformat(end), [
        {"period": f"2024-{m:02d}-01", "n": str(n)} for m, n in months
    ], None


class DataTests(unittest.TestCase):
    def test_annual(self):
        with (Path(__file__).resolve().parents[1] / "site/annual.csv").open() as f:
            rows = {r["year"]: r for r in csv.DictReader(f)}
        for year, expected in [("2024", 1.88), ("2025", 1.69)]:
            r = rows[year]
            total = int(r["major_felonies"])
            self.assertLessEqual(int(r["robberies"]) + int(r["murders"]), total)
            self.assertEqual(round(total * 1e6 / int(r["trips"]), 2), expected)

    def test_overlap_and_partial(self):
        historic = snapshot("2024-01-31", (1, 90))
        recent = snapshot("2024-03-15", (1, 89), (2, 93), (3, 42))
        self.assertEqual(combine([historic, recent], date(2024, 4, 1)),
                         [("2024-01", 90), ("2024-02", 93)])

    def test_reject_bad_updates(self):
        for pairs in [(), ((1, 0),), ((1, 1), (3, 3)), ((1, 1), (1, 2)), ((1, 1),)]:
            with self.subTest(pairs=pairs), self.assertRaises(ValueError):
                combine([snapshot("2024-03-31", *pairs)], date(2024, 4, 1), "2024-02")
