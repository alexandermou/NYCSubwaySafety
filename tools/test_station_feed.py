import math
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import crosswalk_screen as c  # noqa: E402
import station_feed as f  # noqa: E402


def cx():
    pt = lambda la, lo: (math.radians(la), math.radians(lo))  # noqa: E731
    return {"1": {"names": {"125 St"}, "borough": "MANHATTAN", "pts": [pt(40.8075, -73.9454)], "routes": {"4", "5", "6"}},
            "2": {"names": {"125 St"}, "borough": "MANHATTAN", "pts": [pt(40.8155, -73.9584)], "routes": {"1"}}}


class StationFeed(unittest.TestCase):
    def test_months_stop_at_last_complete_month(self):
        self.assertEqual(list(f.complete_months("2024-03-30"))[-1], "2024-02")
        self.assertEqual(list(f.complete_months("2024-03-31"))[-1], "2024-03")

    def test_nearest_same_name_complex_and_coverage(self):
        x = cx()
        _, assign = c.make_matcher(x, {})
        rows = [
            {"m": "2024-01-01T00:00:00.000", "ky_cd": "105", "station_name": "125 STREET", "boro_nm": "MANHATTAN",
             "latitude": "40.8076", "longitude": "-73.9455", "n": "2"},
            {"m": "2024-01-01T00:00:00.000", "ky_cd": "109", "station_name": "125 STREET", "boro_nm": "MANHATTAN",
             "latitude": "40.8154", "longitude": "-73.9583", "n": "1"},
            {"m": "2024-01-01T00:00:00.000", "ky_cd": "109", "station_name": "(NULL)", "boro_nm": "MANHATTAN",
             "latitude": "40.8154", "longitude": "-73.9583", "n": "4"},
        ]
        complaints, coverage = f.build(rows, "2024-01-31", x, assign)
        got = {(cid, o): n for m, cid, o, n in complaints if n}
        self.assertEqual(got, {("1", "all_major"): 2, ("1", "robbery"): 2, ("2", "all_major"): 1, ("2", "grand_larceny"): 1})
        self.assertEqual(coverage, [("2024-01", 3, 4, 7)])
        self.assertEqual(len(complaints), 2 * 8)  # every complex and offense, zeros written


if __name__ == "__main__":
    unittest.main()
