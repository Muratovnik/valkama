import sqlite3
import unittest
from contextlib import closing

from server.schema_script import execute_script


class SchemaScriptTests(unittest.TestCase):
    def test_trigger_and_rejected_tail_stay_in_the_transaction(self) -> None:
        with closing(sqlite3.connect(":memory:")) as conn:
            conn.execute("BEGIN")
            with self.assertRaisesRegex(RuntimeError, "incomplete"):
                execute_script(
                    conn,
                    "CREATE TABLE t(v); CREATE TRIGGER log AFTER INSERT ON t "
                    "BEGIN INSERT INTO t VALUES (';'); END; INSERT INTO t VALUES ('a'); SELECT 1",
                )
            self.assertEqual([("a",), (";",)], conn.execute("SELECT v FROM t").fetchall())
            conn.rollback()
            self.assertFalse(conn.execute("SELECT name FROM sqlite_schema").fetchall())
