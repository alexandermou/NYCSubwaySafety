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

    def test_far_and_equidistant_locations_are_held(self):
        x = cx()
        _, assign = c.make_matcher(x, {})
        # about 600 m south of complex 1: held for review, not assigned
        self.assertEqual(assign("MANHATTAN", "125 STREET", "40.8021", "-73.9454")[:2], (None, "review_400_800"))
        # midway between the two 125 St complexes on the same line of latitude
        x["2"]["pts"] = [(math.radians(40.8075), math.radians(-73.9474))]
        self.assertEqual(assign("MANHATTAN", "125 STREET", "40.8075", "-73.9464")[:2], (None, "equidistant"))

    def test_system_offenses_include_unmatched(self):
        rows = [{"m": "2024-01-01T00:00:00.000", "ky_cd": "101", "station_name": "", "boro_nm": "", "latitude": None, "longitude": None, "n": "1"},
                {"m": "2024-01-01T00:00:00.000", "ky_cd": "105", "station_name": "125 STREET", "boro_nm": "MANHATTAN", "latitude": "40.8", "longitude": "-73.9", "n": "3"},
                {"m": "2024-02-01T00:00:00.000", "ky_cd": "105", "station_name": "X", "boro_nm": "X", "latitude": None, "longitude": None, "n": "9"}]
        got = {(m, o): n for m, o, n in f.system_offenses(rows, "2024-01-31")}
        self.assertEqual(got[("2024-01", "all_major")], 4)
        self.assertEqual(got[("2024-01", "murder")], 1)
        self.assertEqual(got[("2024-01", "robbery")], 3)
        self.assertEqual(got[("2024-01", "rape")], 0)
        self.assertNotIn(("2024-02", "robbery"), got)  # incomplete month left out

    def test_month_end(self):
        self.assertEqual(f.month_end("2024-12"), "2025-01")
        self.assertEqual(f.month_end("2025-03"), "2025-04")

    def test_reconcile_with_monthly_totals(self):
        cov = [("2024-01", 3, 1, 100), ("2024-02", 3, 1, 200)]
        self.assertEqual(f.reconcile(cov, {"2024-01": 100, "2024-02": 200}), [])
        self.assertEqual(f.reconcile(cov, {"2024-01": 100, "2024-02": 210}), [("2024-02", 200, 210)])
        self.assertEqual(f.reconcile(cov, {"2024-01": 100}), [])  # not refreshed yet
        self.assertEqual(f.reconcile(cov, {"2024-02": 200}), [("2024-01", 100, None)])


if __name__ == "__main__":
    unittest.main()
