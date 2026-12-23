"""Short reads and long ones take turns, so neither queue waits out the other."""

from __future__ import annotations

import threading
import time
import unittest

from server.analytics.turns import Turns


class TurnsTests(unittest.TestCase):
    def test_the_two_queues_alternate_while_both_have_somebody_waiting(self) -> None:
        turns = Turns()
        served: list[str] = []

        def take(ahead: bool) -> None:
            with turns.turn(ahead=ahead):
                served.append("ahead" if ahead else "ordinary")

        threads = []
        with turns:
            for ahead in (False, False, False, True, True):
                threads.append(threading.Thread(target=take, args=(ahead,)))
                threads[-1].start()
            deadline = time.monotonic() + 5
            while sum(turns._waiting.values()) != 5 and time.monotonic() < deadline:
                time.sleep(0.005)
            self.assertEqual((5, []), (sum(turns._waiting.values()), served))
        for thread in threads:
            thread.join(5)
        self.assertEqual(["ahead", "ordinary", "ahead", "ordinary", "ordinary"], served)

    def test_a_failure_inside_a_turn_gives_it_up(self) -> None:
        turns = Turns()
        for ahead in (True, False):
            with self.assertRaises(LookupError), turns.turn(ahead=ahead):
                raise LookupError
        with turns:
            self.assertEqual(0, sum(turns._waiting.values()))


if __name__ == "__main__":
    unittest.main()
