import unittest

from server import intervals


class IntervalTests(unittest.TestCase):
    def test_touching_nested_and_empty(self) -> None:
        self.assertEqual(
            [(1, 5), (7, 8)], list(intervals.joined([(7, 8), (3, 5), (1, 3), (1, 2), (6, 6)]))
        )

    def test_partition_clips_ordered_overlaps(self) -> None:
        spans = [(0.0, 2.0), (1.0, 3.0), (5.0, 9.0)]
        self.assertEqual(
            [(1.0, 3.0, True), (3.0, 5.0, False), (5.0, 7.0, True)],
            list(intervals.partition(1.0, 7.0, intervals.joined(spans))),
        )
        self.assertEqual([(3.0, 5.0)], intervals.outside(1.0, 7.0, spans))
