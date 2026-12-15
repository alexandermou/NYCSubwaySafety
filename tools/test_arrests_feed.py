import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import arrests_feed as a  # noqa: E402


class ArrestsFeed(unittest.TestCase):
    def test_groups_levels_and_small_cells(self):
        m = "2025-01-01T00:00:00.000"
        rows = [
            {"m": m, "law_cat_cd": "F", "ofns_desc": "ROBBERY", "n": "12", "kind": "all"},
            {"m": m, "law_cat_cd": "M", "ofns_desc": "OTHER OFFENSES RELATED TO THEFT", "n": "40", "kind": "all"},
            {"m": m, "law_cat_cd": "M", "n": "37", "kind": "fare"},
            {"m": m, "law_cat_cd": "9", "ofns_desc": "OTHER STATE LAWS", "n": "2", "kind": "all"},
            {"m": "2025-02-01T00:00:00.000", "law_cat_cd": "F", "ofns_desc": "ROBBERY", "n": "9", "kind": "all"},
        ]
        out = a.build(rows, "2025-01-31")  # February is incomplete and dropped
        self.assertEqual(out, [("2025-01", "F", "major_felony", 12), ("2025-01", "M", "fare_evasion", 37),
                               ("2025-01", "M", "other", ""), ("2025-01", "other", "other", "")])

    def test_fare_cannot_exceed_non_major(self):
        rows = [{"m": "2025-01-01T00", "law_cat_cd": "M", "n": "5", "kind": "fare"}]
        with self.assertRaises(ValueError):
            a.build(rows, "2025-01-31")


if __name__ == "__main__":
    unittest.main()
