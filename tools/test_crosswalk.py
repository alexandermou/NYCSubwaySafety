import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import crosswalk_screen as c  # noqa: E402


class CrosswalkNames(unittest.TestCase):
    def test_reversed_segments_match(self):
        self.assertEqual(c.score("42 ST.-TIMES SQUARE", "Times Sq-42 St"), 1.0)
        self.assertEqual(c.score("STILLWELL AVENUE-CONEY ISLAND", "Coney Island-Stillwell Av"), 1.0)

    def test_swapped_numbers_do_not_match(self):
        self.assertLess(c.score("4 AV-9 ST", "9 Av-4 St"), 1.0)

    def test_direction_word_is_not_ignored(self):
        self.assertLess(c.score("149 ST.-GRAND CONCOURSE", "E 149 St"), 1.0)
        self.assertEqual(c.score("WEST 4 STREET", "W 4 St-Wash Sq"), 1.0)

    def test_plurals_and_truncation(self):
        self.assertEqual(c.score("182-183 STREETS", "182-183 Sts"), 1.0)
        self.assertEqual(c.score("42 ST-PORT AUTHORITY BUS TERMI", "42 St-Port Authority Bus Terminal"), 1.0)
        self.assertEqual(c.score("81 ST.-MUSEUM OF NATURAL HISTO", "81 St-Museum of Natural History"), 1.0)

    def test_specific_name_beats_generic(self):
        self.assertEqual(c.score_parts("116 ST.-COLUMBIA UNIVERSITY", "116 St-Columbia University"), (True, 2))
        self.assertEqual(c.score_parts("116 ST.-COLUMBIA UNIVERSITY", "116 St"), (True, 1))


if __name__ == "__main__":
    unittest.main()
