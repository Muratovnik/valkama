import unittest

from server.planning.fences import Fence


class FenceTests(unittest.TestCase):
    def test_quoted_fence_needs_a_matching_close_at_least_as_long(self) -> None:
        fence = Fence()
        for line in ("> ~~~~python", "> ~~~", "> ````", "> ~~~~text", "inside", "> ~~~~~"):
            self.assertTrue(fence.consume(line))
        self.assertFalse(fence.consume("outside"))
