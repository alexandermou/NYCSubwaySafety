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
