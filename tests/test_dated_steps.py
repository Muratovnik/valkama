"""Which steps name a day they wait for, and which only mention one."""

from __future__ import annotations

import datetime as dt
import unittest

from server.planning import dated_steps

WRITTEN = dt.date(2030, 11, 20)


class DayTests(unittest.TestCase):
    def test_a_step_that_waits_for_a_day_names_it(self) -> None:
        cases = {
            "2030-12-05: compare the runs": "2030-12-05",
            "05.12.2030: compare the runs": "2030-12-05",
            "05.12: compare the runs": "2030-12-05",
            "05.12 or later: the price of a start": "2030-12-05",
            "05.12 или позже: цена запуска": "2030-12-05",
            "Measure a week after the change (not before 2030-12-05): the share": "2030-12-05",
            "Замер после правки: не раньше 05.12 доля отказов": "2030-12-05",
            "Запись начата, не позже 28.11: дата здесь": "2030-11-28",
            "Report by 2030-12-05": "2030-12-05",
            # A day earlier in the year than the item was created is next year's.
            "12.01: compare the runs": "2031-01-12",
        }
        for text, day in cases.items():
            with self.subTest(text=text):
                self.assertEqual(dt.date.fromisoformat(day), dated_steps.day_of(text, WRITTEN))

    def test_a_step_that_mentions_a_day_waits_for_none(self) -> None:
        cases = (
            "05.12.2030, the owner: «no tests». Keep the main rule",
            "The rule stands (the owner, 05.12: «keep it»)",
            "Release after 2.6 and a live check",
            "Raise the floor to 3.14",
            "Not before 3.2 is out",
            "The plan in docs/research/2030-12-05-review.md is adopted",
            "The entry «Until 2030-11-17» is removed",
            "Compared with 23-25.11 and no higher",
            "by 05.12 the copy has no pictures",
            "99.99: not a day",
            "05.12.20.1: a version",
        )
        for text in cases:
            with self.subTest(text=text):
                self.assertIsNone(dated_steps.day_of(text, WRITTEN))


if __name__ == "__main__":
    unittest.main()
