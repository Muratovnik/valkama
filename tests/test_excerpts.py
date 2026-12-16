"""The stretch of a text around a hit: one line, bounded, cut at words, marked where cut."""

from __future__ import annotations

import unittest

from server.excerpts import CUT, window


def around(text: str, hit: str, width: int, lead: int | None = None) -> tuple[str, str, str]:
    start = text.index(hit)
    return window(text, start, start + len(hit), width=width, lead=lead)


class WindowTests(unittest.TestCase):
    def test_a_text_that_fits_is_whole_on_one_line(self) -> None:
        self.assertEqual(
            ("the ", "flux capacitor", " hums"),
            around("the\n\tflux capacitor  hums", "flux capacitor", 40),
        )

    def test_both_cut_sides_drop_the_broken_word_and_say_the_text_goes_on(self) -> None:
        text = "alpha bravo charlie delta echo NEEDLE foxtrot golf hotel india juliet"
        before, hit, after = around(text, "NEEDLE", 30, lead=12)
        # The eleven characters before the hit begin at a word; the cut after it
        # breaks "golf", which goes.
        self.assertEqual((f"{CUT}delta echo ", "NEEDLE", f" foxtrot{CUT}"), (before, hit, after))
        self.assertLessEqual(len(before + hit + after), 30)

    def test_a_cut_at_a_space_keeps_the_whole_word_beside_it(self) -> None:
        before, _, after = around("aaaa bbbb NEEDLE cccc dddd", "NEEDLE", 20, lead=6)
        self.assertEqual(f"{CUT}bbbb ", before)
        self.assertEqual(f" cccc{CUT}", after)

    def test_a_side_with_no_space_is_kept_cut_rather_than_emptied(self) -> None:
        before, hit, after = around("x" * 50 + "NEEDLE" + "y" * 50, "NEEDLE", 30, lead=10)
        self.assertEqual((CUT + "x" * 9, "NEEDLE", "y" * 13 + CUT), (before, hit, after))

    def test_whitespace_folds_in_each_part_so_the_hit_stays_as_found(self) -> None:
        text = "lead\n\nthe  phrase\twith gaps\n" + "tail " * 30
        start = text.index("the  phrase")
        before, hit, after = window(text, start, start + len("the  phrase\twith"), width=40)
        self.assertEqual(
            ("lead ", "the phrase with", " gaps tail tail" + CUT), (before, hit, after)
        )

    def test_a_hit_longer_than_the_room_is_cut_itself(self) -> None:
        before, hit, after = around("ab " + "N" * 40 + " cd", "N" * 40, 20, lead=0)
        self.assertEqual(CUT, before)
        self.assertEqual("N" * 18, hit)
        self.assertEqual(CUT, after)

    def test_no_hit_cuts_from_the_start(self) -> None:
        self.assertEqual(("", "", f"one two{CUT}"), window("one two three four", 0, 0, width=12))


if __name__ == "__main__":
    unittest.main()
