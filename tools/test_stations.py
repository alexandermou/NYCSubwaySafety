import tempfile
import unittest
from pathlib import Path

from stations import build


class StationTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.src = Path(tmp.name)
        self.dest = self.src / "out"
        (self.src / "complexes.csv").write_text(
            "complex_id,name,borough,lat,lon,routes\n"
            "1,Main,Queens,40.71,-73.9,A C A\n"
            "2,Main,Brooklyn,40.71,-73.9,B\n"
            "3,Main,Queens,40.711,-73.9,D\n")
        (self.src / "monthly.csv").write_text("month,major_complaints\n2024-01,10\n")
        (self.src / "groups.csv").write_text(
            "month,offense,borough,name,lat,lon,complaints\n"
            "2024-01,robbery,QUEENS,main,40.71,-73.9,4\n"
            "2024-01,burglary,Queens,Main,40.7105,-73.9,3\n"
            "2024-01,robbery,Queens,Main,40.8,-73.9,2\n"
            "2024-01,robbery,,Main,,,1\n")
        (self.src / "entries.csv").write_text(
            "month,complex_id,entries\n2024-01,1,100\n2024-01,2,0\n2024-02,3,500\n")

    def test_reconciliation(self):
        reasons = build(self.src, self.dest, 80)
        self.assertEqual(reasons, {("2024-01", "missing"): 1, ("2024-01", "ambiguous"): 3,
                                   ("2024-01", "no_match"): 2})
        def rows(name):
            return (self.dest / (name + ".csv")).read_text().splitlines()[1:]
        self.assertEqual(rows("station_coverage"), ["2024-01,4,6,10"])
        self.assertEqual(rows("station_entries"), ["2024-01,1,100", "2024-01,2,0", "2024-01,3,"])
        self.assertIn("2024-01,1,robbery,4", rows("station_complaints"))
        self.assertIn("2024-01,1,all_major,4", rows("station_complaints"))
        self.assertTrue(rows("stations")[0].endswith(",A C"))

    def test_incomplete_extract(self):
        (self.src / "monthly.csv").write_text("month,major_complaints\n2024-01,11\n")
        with self.assertRaises(ValueError):
            build(self.src, self.dest, 80)
        self.assertFalse(self.dest.exists())

    def test_duplicate_entries(self):
        with (self.src / "entries.csv").open("a") as f:
            f.write("2024-01,1,200\n")
        with self.assertRaises(ValueError):
            build(self.src, self.dest, 80)
