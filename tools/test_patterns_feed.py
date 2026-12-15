import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import patterns_feed as p  # noqa: E402


class PatternsFeed(unittest.TestCase):
    def test_slots_offenses_and_missing(self):
        rows = [  # 2025-03-01 is a Saturday
            {"cmplnt_fr_dt": "2025-03-01T00:00:00.000", "cmplnt_fr_tm": "02:15:00", "ky_cd": "105", "n": "3"},
            {"cmplnt_fr_dt": "2025-03-01T00:00:00.000", "cmplnt_fr_tm": None, "ky_cd": "109", "n": "1"},
            {"cmplnt_fr_dt": "2025-03-03T00:00:00.000", "cmplnt_fr_tm": "17:00:00", "ky_cd": "343", "n": "5"},
            {"cmplnt_fr_dt": "2024-12-31T00:00:00.000", "cmplnt_fr_tm": "10:00:00", "ky_cd": "105", "n": "9"},
        ]
        t, m, missing, flags = p.build(rows, {2025})
        cell = {(o, wd, h): n for o, wd, h, n in t}
        self.assertEqual(cell["major_felony", 6, 2], 3)
        self.assertEqual(cell["robbery", 6, 2], 3)
        self.assertEqual(cell["theft_of_services", 1, 17], 5)
        self.assertEqual(cell["major_felony", 1, 17], 0)  # theft of services never in major felonies
        self.assertEqual(missing["major_felony"], 1)
        self.assertEqual(len(t), len(p.OFFENSES) * 168)
        mon = {(o, y, mm): n for o, y, mm, n in m}
        self.assertEqual(mon["major_felony", 2025, 3], 4)  # monthly counts include missing times
        self.assertEqual(flags, [])

    def test_midnight_spike_flagged(self):
        rows = [{"cmplnt_fr_dt": "2025-01-06T00:00:00", "cmplnt_fr_tm": "00:00:00", "ky_cd": "109", "n": "30"},
                {"cmplnt_fr_dt": "2025-01-06T00:00:00", "cmplnt_fr_tm": "01:00:00", "ky_cd": "109", "n": "5"}]
        self.assertIn("grand_larceny:00", p.build(rows, {2025})[3])


if __name__ == "__main__":
    unittest.main()
