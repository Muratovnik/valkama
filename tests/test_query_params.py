import unittest

from server.executions import api as executions
from server.memory import api as memory
from server.planning import api as planning


class LimitTests(unittest.TestCase):
    def test_shared_range_distinct_boundary_exceptions(self) -> None:
        for cls in (
            executions.ExecutionHttpError,
            memory.MemoryHttpError,
            planning.PlanningHttpError,
        ):
            for value in (2**63, -(2**63)):
                with self.subTest(boundary=cls, value=value), self.assertRaises(cls) as caught:
                    cls.limit({"limit": [str(value)]}, 20)
                self.assertEqual(
                    (
                        400,
                        {
                            "error": {
                                "code": "invalid_request",
                                "message": "limit must be an integer",
                            }
                        },
                    ),
                    caught.exception.response(),
                )
            self.assertEqual(2**63 - 1, cls.limit({"limit": [str(2**63 - 1)]}, 20))
