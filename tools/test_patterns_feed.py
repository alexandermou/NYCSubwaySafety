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
        t, m, missing, flags = p.build(rows, p.window((2025, 12)))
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
        self.assertIn("grand_larceny:00", p.build(rows, p.window((2025, 12)))[3])

    def test_rolling_window(self):
        w = p.window((2026, 9))
        self.assertEqual((w[0], w[-1], len(w)), ((2025, 10), (2026, 9), 12))
        rows = [{"cmplnt_fr_dt": "2025-09-30T00:00:00", "cmplnt_fr_tm": "10:00:00", "ky_cd": "105", "n": "4"},
                {"cmplnt_fr_dt": "2025-10-01T00:00:00", "cmplnt_fr_tm": "10:00:00", "ky_cd": "105", "n": "2"},
                {"cmplnt_fr_dt": "2026-09-30T00:00:00", "cmplnt_fr_tm": "10:00:00", "ky_cd": "105", "n": "3"}]
        t, m, _, _ = p.build(rows, w)
        self.assertEqual(sum(n for o, *_, n in t if o == "robbery"), 5)  # September 2025 is outside
        self.assertEqual([(y, mm) for o, y, mm, _ in m if o == "robbery"], w)  # chronological rows

    def test_last_complete(self):
        self.assertEqual(p.last_complete("2026-09-30T00:00:00.000"), (2026, 9))
        self.assertEqual(p.last_complete("2026-10-15T00:00:00.000"), (2026, 9))
        self.assertEqual(p.last_complete("2026-01-03"), (2025, 12))

    def test_station_counts(self):
        rows = [  # 2026-01-05 is a Monday
            {"cmplnt_fr_dt": "2026-01-05T00:00:00", "cmplnt_fr_tm": "08:10:00", "ky_cd": "105", "n": "2",
             "station_name": "TIMES SQUARE", "boro_nm": "MANHATTAN", "latitude": "40.75", "longitude": "-73.98"},
            {"cmplnt_fr_dt": "2026-01-05T00:00:00", "cmplnt_fr_tm": None, "ky_cd": "109", "n": "1",
             "station_name": "TIMES SQUARE", "boro_nm": "MANHATTAN", "latitude": "40.75", "longitude": "-73.98"},
            {"cmplnt_fr_dt": "2026-01-06T00:00:00", "cmplnt_fr_tm": "09:00:00", "ky_cd": "106", "n": "4",
             "station_name": None, "boro_nm": "BRONX", "latitude": None, "longitude": None},
        ]
        assign = lambda boro, name, lat, lon: ("611", "name", None, 0)  # noqa: E731
        t, m, seen = p.build_stations(rows, p.window((2026, 9)), assign)
        self.assertEqual(seen, {"total": 7, "matched": 3})
        self.assertIn(("611", "major_felony", 1, 8, 2), t)
        self.assertIn(("611", "robbery", 1, 8, 2), t)
        self.assertEqual(sum(n for *_, n in t if _[1] == "major_felony"), 2)  # no time: month only
        self.assertIn(("611", "major_felony", 2026, 1, 3), m)

    def test_station_hour_entries_pages(self):
        calls = []
        def fake(url):
            calls.append(url)
            if "offset=0" in url:
                return [{"station_complex_id": "611", "dow": "0", "hh": "8", "e": "10.4"},
                        {"station_complex_id": "1", "dow": "1", "hh": "9", "e": "5"}]
            return [{"station_complex_id": "611", "dow": "0", "hh": "8", "e": "1"}]
        old = p.refresh.read
        p.refresh.read = fake
        try:
            rows = p.station_hour_entries([(2026, 1)], page=2)
        finally:
            p.refresh.read = old
        self.assertEqual(len(calls), 2)  # second page fetched, then stopped
        self.assertEqual(rows, [("1", 1, 9, 5), ("611", 7, 8, 11)])  # Sunday is 7


if __name__ == "__main__":
    unittest.main()
