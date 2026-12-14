import json
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError

import pipeline as p
import refresh


class PipelineTests(unittest.TestCase):
    def test_retry(self):
        with patch.object(refresh.time, "sleep") as sleep, patch.object(refresh, "urlopen") as get:
            get.side_effect = TimeoutError()
            with self.assertRaises(TimeoutError):
                refresh.read("url")
            self.assertEqual(get.call_count, 3)
            self.assertEqual(sleep.call_count, 2)
            get.side_effect = HTTPError("url", 400, "", {}, None)
            with self.assertRaises(HTTPError):
                refresh.read("url")
            self.assertEqual(get.call_count, 4)

    def test_entries(self):
        row = dict(month="2024-01-01", station_complex_id="1", ridership="15.0")
        today = date(2024, 4, 1)
        self.assertEqual(p.ridership([row, dict(row, month="2024-04-01")], today),
                         {("2024-01", "1"): 15})
        for bad in (row, dict(row, ridership="0.1"), dict(row, month="2024-03-01")):
            with self.assertRaises(ValueError):
                p.ridership([row, bad], today)

    def test_groups(self):
        row = dict(period="2024-01-01", station_name="Main", boro_nm="Queens",
                   latitude="40.7", longitude="-73.9", n="3")
        loc = [(date(2024, 1, 31), [row, dict(period=row["period"], n="1")])]
        index = {("QUEENS", "MAIN"): {("1", p.point(40.7, -73.9))}}
        entries = {("2024-01", "1"): 500}
        totals = {"2024-01": 4}
        self.assertEqual(p.coverage(loc, totals, index, entries), [("2024-01", 3, 1, 4, 3)])
        with self.assertRaises(ValueError):
            p.coverage(loc, {"2024-01": 5}, index, entries)
        with self.assertRaises(ValueError):
            p.coverage(loc, totals, index, {("2024-02", "1"): 500})
        index["QUEENS", "MAIN"].add(("2", p.point(40.7, -73.9)))
        self.assertIsNone(p.match(index, row))

    def test_last_good(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            def build(stage, previous):
                for name in p.FILES:
                    (stage / name).write_text("verified")
                (stage / "freshness.json").write_text('{"checked_at":"then","latest_month":"2024-01","ridership_latest_month":"2024-01"}')
                return {}
            with patch.object(p, "build", build):
                p.run(folder)
                info = folder / "freshness.json"
                self.assertEqual(json.loads(info.read_text())["status"], "ok")
                p.run(folder)
                self.assertEqual(json.loads(info.read_text())["status"], "no_change")
            with patch("builtins.print"), patch.object(p, "build", side_effect=ValueError()), self.assertRaises(ValueError):
                p.run(folder)
            meta = json.loads(info.read_text())
            self.assertEqual((meta["status"], meta["last_success_at"]), ("failed", "then"))
            for name in p.FILES:
                self.assertEqual((folder / name).read_text(), "verified")

    def test_prior_entry_cannot_disappear(self):
        with tempfile.TemporaryDirectory() as tmp:
            old = Path(tmp)
            new = old / "stage"
            new.mkdir()
            header = "month,complex_id,entries\n"
            (old / "station_entries.csv").write_text(header + "2024-01,1,0\n")
            (new / "station_entries.csv").write_text(header + "2024-01,2,1\n")
            with self.assertRaises(ValueError):
                p.check_history(old, new)

    def test_transfer_stops(self):
        row = dict(gtfs_stop_id="A", station_id="1", complex_id="2", borough="Q",
                   stop_name="Main", daytime_routes="A C", gtfs_latitude="40.7",
                   gtfs_longitude="-73.9")
        index = p.station_index([row, dict(row, gtfs_stop_id="B")])
        self.assertEqual(len(index["QUEENS", "MAIN"]), 1)
        with self.assertRaises(ValueError):
            p.station_index([row, row])

    def test_fields_are_separate_from_matches(self):
        stats = p.Counter()
        row = dict(station_name="86th Street", boro_nm="Queens",
                   latitude="40.7", longitude="-73.9")
        index = {("QUEENS", "86 ST"): {("1", p.point(40.7, -73.9))}}
        p.diagnose(index, row, stats, 5)
        p.diagnose(index, dict(row, station_name="(null)"), stats, 3)
        p.diagnose(index, dict(row, longitude=None), stats, 2)
        self.assertEqual((stats["total"], stats["named"], stats["point"], stats["both"]),
                         (10, 7, 8, 5))
        self.assertEqual(stats["different_name_nearby"], 5)
        self.assertEqual(stats["normalized"], 5)
        self.assertEqual(stats["strict"], 0)
        index["QUEENS", "86 ST"].add(("2", p.point(40.7, -73.9)))
        p.diagnose(index, row, stats, 1)
        self.assertEqual(stats["multiple_near"], 1)
        self.assertEqual(stats["normalized"], 5)
