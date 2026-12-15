import json
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import freshness_check as f  # noqa: E402


def folder(tmp, base="2026-09", patterns="2026-09", entries="2026-09", arrests="2026-08", checked="2026-12-14"):
    d = Path(tmp)
    (d / "freshness.json").write_text(json.dumps({"checked_at": checked + "T11:00:00+00:00", "latest_month": base}))
    (d / "monthly.csv").write_text(f"month,major_complaints\n2026-08,190\n{base},186\n2026-10,\n")
    for name in ("system_offenses.csv", "station_complaints.csv", "station_coverage.csv"):
        (d / name).write_text(f"month,x\n{base},1\n")
    (d / "patterns_meta.json").write_text(json.dumps({"start": "x", "end": patterns + "-30"}))
    (d / "station_entries.csv").write_text(f"month,complex_id,entries\n{entries},1,5\n2026-10,1,\n")
    (d / "transit_arrests_monthly.csv").write_text(f"month,level,group,arrests\n{arrests},F,x,3\n2026-10,F,x,\n")
    return d


class Freshness(unittest.TestCase):
    def test_current(self):
        with tempfile.TemporaryDirectory() as t:
            self.assertEqual(f.check(folder(t), date(2026, 12, 15))[1], [])

    def test_lagging_page_feed(self):
        with tempfile.TemporaryDirectory() as t:
            p = f.check(folder(t, patterns="2025-12"), date(2026, 12, 15))[1]
            self.assertEqual(len(p), 1)
            self.assertIn("time patterns", p[0])

    def test_old_data_and_stale_check(self):
        with tempfile.TemporaryDirectory() as t:
            p = f.check(folder(t, checked="2026-11-01"), date(2027, 5, 1))[1]
            self.assertTrue(any("last ran" in x for x in p))
            self.assertTrue(any("days ago" in x and "complaint month" in x for x in p))

    def test_side_feeds_may_trail_a_little(self):
        with tempfile.TemporaryDirectory() as t:
            self.assertEqual(f.check(folder(t, entries="2026-06", arrests="2026-06"), date(2026, 12, 15))[1], [])
            p = f.check(folder(t, arrests="2026-05"), date(2026, 12, 15))[1]
            self.assertTrue(any("arrests" in x for x in p))


if __name__ == "__main__":
    unittest.main()
