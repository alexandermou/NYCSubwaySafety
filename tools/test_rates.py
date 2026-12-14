"""Synthetic examples only."""
import unittest
from dataclasses import replace
from datetime import date

from rates import Coverage, per_million


MONTH = Coverage(date(2025, 1, 1), date(2025, 1, 31), "subway", "citywide")


class RateTests(unittest.TestCase):
    def rate(self, complaints, trips, scope=MONTH):
        return per_million(complaints=complaints, trips=trips,
                           complaint_scope=MONTH, trip_scope=scope)

    def test_scale(self):
        self.assertEqual(self.rate(3, 750_000), 4)
        self.assertEqual(self.rate(1, 2_000_000), 0.5)

    def test_zero_is_distinct_from_unknown(self):
        self.assertEqual(self.rate(0, 100), 0)
        for counts in [(None, 100), (2, None), (2, 0), (0, 0)]:
            with self.subTest(counts=counts):
                self.assertIsNone(self.rate(*counts))

    def test_mismatched_coverage(self):
        for scope in [replace(MONTH, system="bus"),
                      replace(MONTH, geography="Brooklyn"),
                      replace(MONTH, end=date(2025, 1, 30))]:
            with self.subTest(scope=scope), self.assertRaises(ValueError):
                self.rate(2, 100, scope)

    def test_invalid_totals(self):
        for counts in [(-1, 100), (2, -1), (True, 100), (1.5, 100)]:
            with self.subTest(counts=counts), self.assertRaises(ValueError):
                self.rate(*counts)
