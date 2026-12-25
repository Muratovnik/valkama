"""Schema 36 to 37: the watches, the put-offs and the scripts' approvals carried over once.

The store is the one schema 36's last build declared (`fixtures/store-schema-36.sql`, held to
that build's digest), with a watch of every kind, waiting and ended, two watches a script the
owner approved ran for, a question still asking about another script, and one put-off item
for each way an acceptance can stand in the history. What the rows must hold afterwards is
written here by hand.
"""

from __future__ import annotations

import contextlib
import json
import os
import shutil
import sqlite3
import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path
from unittest import mock

from server import store, store_steps
from server.planning import leases, service
from tests import schema25
from tests.test_store_schema_pin import declaration_digest

FIXTURE = Path(__file__).parent / "fixtures" / "store-schema-36.sql"
#: The declaration schema 36 was pinned to (`test_store_schema_pin`), its last build's word.
DIGEST = "edd104432f8ab48db3a17fdbe5de769731b662f1a66fc94c7467691b3b12eac2"
AT = "2030-03-04T10:00:00Z"
#: The day the put-offs wait for, and a moment once it has come.
DAY = "2030-04-01T00:00:00Z"
CAME = datetime(2030, 4, 1, 0, 0, 1, tzinfo=UTC)
STATES = (
    "triage",
    "deferred",
    "ready",
    "active",
    "review",
    "blocked",
    "completed",
    "cancelled",
    "container",
)
Events = tuple[tuple[str, str], ...]
#: The put-off tasks by number: what happened to each before the move that put it off, and
#: the acceptance it had then, which the step keeps.
PUT_OFF: dict[int, tuple[Events, str | None]] = {
    # Accepted, with an event that says by whom.
    10: (
        (("created", "triage"), ("accepted", "owner: said so"), ("transitioned", "ready")),
        "owner",
    ),
    # Put off before and again: the acceptance outlives a move to deferred.
    11: (
        (("created", "ready"), ("accepted", "inherited"), ("transitioned", "deferred")),
        "inherited",
    ),
    # Accepted, then moved to triage, which took the acceptance away.
    12: ((("accepted", "agent"), ("transitioned", "triage: again")), None),
    # Moved to triage and accepted anew: the last acceptance counts.
    13: (
        (
            ("accepted", "agent"),
            ("transitioned", "triage"),
            ("accepted", "assignment"),
            ("transitioned", "active"),
        ),
        "assignment",
    ),
    # Accepted before the events were kept: the state it was put off from says so.
    14: ((("created", "ready"),), "migrated"),
    15: ((("created", "triage"), ("transitioned", "active")), "migrated"),
    16: ((("created", "triage"), ("transitioned", "review: to check")), "migrated"),
    17: ((("created", "triage"), ("transitioned", "blocked: a vendor")), "migrated"),
    # Once ready, then in triage: neither the events nor the state say it was accepted.
    18: ((("created", "ready"), ("transitioned", "triage")), None),
    # Never accepted.
    19: ((("created", "triage"),), None),
}
#: Tasks put off on the other conditions, never accepted, each with every column of its row but
#: the item and the reason. No two numbers of a row are equal, so none passes for another.
OTHER_CONDITIONS: dict[int, dict[str, object]] = {
    21: {"until_at": DAY, "until_comments": 3, "comments_after": 7, "call_id": 101},
    22: {"until_item_id": "i2", "call_id": 102},
    # Its day came and the owner was asked: it waits for the answer.
    23: {"until_at": AT, "call_id": 103, "reached_at": "2030-03-04T11:30:00Z"},
}
#: The columns a put-off had at schema 36, none of which the step may touch.
PUT_OFF_KEPT = (
    "work_item_id, until_at, until_item_id, until_comments, comments_after, reason, call_id,"
    " since, reached_at"
)
#: What the conditions of the watches must read as parameters, by watch.
PARAMS = {
    "state": {"item": "i2", "state": "review"},
    "answer": {"question": "q-open"},
    "quiet-item": {"item": "i2", "quiet_days": 3},
    "quiet-question": {"question": "q-open", "quiet_days": 4},
    "moment": {"at": DAY},
    "quota": {"at": DAY, "source": "quota"},
    "signal": {"signal": "built"},
    "ended": {"signal": "gone"},
    "script-waits": {
        "argv": ["python", "C:/work/check.py", "--fast"],
        "cwd": "C:/work",
        "every_minutes": 15,
        "timeout_seconds": 60,
    },
    "script-came": {
        "argv": ["python", "C:/work/check.py", "--fast"],
        "cwd": "C:/work",
        "every_minutes": 5,
        "timeout_seconds": 30,
    },
    "script-revoked": {
        "argv": ["python", "C:/work/check.py", "--fast"],
        "cwd": "C:/work",
        "every_minutes": 5,
        "timeout_seconds": 30,
    },
}
#: The columns of a watch that were not its condition's own, which the step must not touch.
KEPT = (
    "watch_id, work_item_id, condition, action, wakes, session_id, agent_id, set_call, since,"
    " expires_at, state, ended_at, ended_call, ended_event, outcome, note"
)


def _seed_items(conn: sqlite3.Connection) -> None:
    conn.execute(
        "INSERT INTO planning_spaces(planning_space_id, name, key) VALUES('s1','Main','MAIN')"
    )
    conn.execute(
        "INSERT INTO workflows(workflow_id, planning_space_id, name, initial_state_id)"
        " VALUES('w1','s1','default','triage')"
    )
    conn.executemany(
        "INSERT INTO workflow_states(state_id, workflow_id, key, name, category, position,"
        " is_terminal) VALUES(?1, 'w1', ?1, ?1, ?1, ?2, ?3)",
        [(key, at, key in ("completed", "cancelled")) for at, key in enumerate(STATES)],
    )
    conn.executemany(
        "INSERT INTO workflow_transitions(workflow_id, from_state_id, to_state_id) VALUES('w1',?,?)",
        [(a, b) for a in STATES[:-1] for b in STATES[:-1] if a != b],
    )
    item = (
        "INSERT INTO work_items(work_item_id, planning_space_id, number, workflow_id, state_id,"
        " kind, title, parent_id, acceptance, accepted_at) VALUES(?,'s1',?,'w1',?,?,?,?,?,?)"
    )
    conn.execute(item, ("i1", 1, "active", "task", "one", None, "owner", AT))
    conn.execute(item, ("i2", 2, "active", "task", "two", None, "owner", AT))
    conn.execute(item, ("goal", 3, "container", "container", "a goal", None, "owner", AT))
    event = "INSERT INTO work_item_events(work_item_id, action, detail, created_at) VALUES(?,?,?,?)"
    put_off = "INSERT INTO work_item_deferrals(work_item_id, until_at, reason, since) VALUES(?,?,'later',?)"
    for number, (before, _accepted) in PUT_OFF.items():
        identity = f"i{number}"
        conn.execute(item, (identity, number, "deferred", "task", identity, None, None, None))
        for minute, (action, detail) in enumerate((*before, ("transitioned", "deferred: later"))):
            conn.execute(event, (identity, action, detail, f"2030-03-04T10:{minute:02}:00Z"))
        conn.execute(put_off, (identity, DAY, AT))
    # One under a goal all accepted, and one under no accepted chain though it has an event.
    conn.execute("UPDATE work_items SET parent_id = 'goal' WHERE work_item_id = 'i11'")
    # A goal put off: it stood open, which no goal does unaccepted.
    conn.execute(item, ("i20", 20, "deferred", "container", "put off", None, None, None))
    for action, detail in (("created", "triage"), ("opened", ""), ("transitioned", "deferred")):
        conn.execute(event, ("i20", action, detail, AT))
    conn.execute(put_off, ("i20", DAY, AT))
    conn.executemany(
        "INSERT INTO execution_events(id, event_uid, kind, identity_state, identity_source)"
        " VALUES(?1, 'call-' || ?1, 'write', 'confirmed', 'claude-hook')",
        [(call,) for call in (101, 102, 103, 104, 105)],
    )
    for number, columns in OTHER_CONDITIONS.items():
        identity = f"i{number}"
        conn.execute(item, (identity, number, "deferred", "task", identity, None, None, None))
        for action, detail in (("created", "triage"), ("transitioned", "deferred: later")):
            conn.execute(event, (identity, action, detail, AT))
        conn.execute(
            "INSERT INTO work_item_deferrals(work_item_id, until_at, until_item_id, until_comments,"
            " comments_after, reason, call_id, since, reached_at) VALUES(:item, :until_at,"
            " :until_item_id, :until_comments, :comments_after, 'news', :call_id, :since,"
            " :reached_at)",
            {
                "until_at": None,
                "until_item_id": None,
                "until_comments": None,
                "comments_after": None,
                "reached_at": None,
                **columns,
                "item": identity,
                "since": "2030-03-04T10:30:00Z",
            },
        )


def _seed_watches(conn: sqlite3.Connection) -> None:
    ask = (
        "INSERT INTO work_item_requests(request_id, work_item_id, kind, prompt, fields_json,"
        " author, created_at, status, prompt_key, prompt_values) VALUES(?,'i1','question',?,"
        "'[]','valkama',?,?,?,?)"
    )
    conn.execute(ask, ("q-open", "Which?", AT, "pending", None, None))
    conn.execute(ask, ("q-asked", "May it run other.py?", AT, "pending", "script_asked", "{}"))
    conn.execute(ask, ("q-said", "May it run check.py?", AT, "answered", "script_asked", "{}"))
    conn.execute("UPDATE work_item_requests SET revision = 4 WHERE request_id = 'q-asked'")
    text = json.dumps({"argv": ["python", "C:/work/check.py", "--fast"], "cwd": "C:/work"})
    other = json.dumps({"argv": ["python", "C:/work/other.py"], "cwd": "C:/work"})
    conn.executemany(
        "INSERT INTO watch_scripts(script_hash, text_json, state, request_id, created_at)"
        " VALUES(?,?,?,?,?)",
        [("a" * 64, text, "approved", "q-said", AT), ("b" * 64, other, "asked", "q-asked", AT)],
    )
    insert = (
        "INSERT INTO work_item_watches(watch_id, work_item_id, condition, target_item_id,"
        " target_state, request_id, quiet_days, at, at_source, signal, script_hash, action, wakes,"
        " session_id, agent_id, set_call, since, expires_at, state, ended_at, ended_call,"
        " ended_event, outcome, note, outcome_key, outcome_values) VALUES(:watch_id, 'i1', :condition, :target_item_id, :target_state,"
        " :request_id, :quiet_days, :at, :at_source, :signal, :script_hash, :action, :wakes, 's',"
        " :agent_id, :set_call, :since, :expires_at, :state, :ended_at, :ended_call,"
        " :ended_event, :outcome, :note, :outcome_key, :outcome_values)"
    )
    blank = dict.fromkeys(
        [
            "target_item_id",
            "target_state",
            "request_id",
            "quiet_days",
            "at",
            "at_source",
            "signal",
            "script_hash",
            "agent_id",
            "set_call",
            "ended_at",
            "ended_call",
            "ended_event",
            "outcome",
            "note",
            "outcome_key",
            "outcome_values",
        ]
    )
    waits = {**blank, "action": "wake", "wakes": "setter", "since": AT, "state": "waiting",
             "expires_at": "2030-04-30T00:00:00Z"}  # fmt: skip
    ended = {**waits, "state": "fired", "ended_at": AT, "outcome": "it exited 0", "note": "ok"}
    script = {"condition": "script", "script_hash": "a" * 64}
    for watch in (
        {"watch_id": "state", "condition": "state", "target_item_id": "i2", "target_state": "review"},
        {"watch_id": "answer", "condition": "answer", "request_id": "q-open", "action": "triage"},
        {"watch_id": "quiet-item", "condition": "silence", "target_item_id": "i2", "quiet_days": 3},
        {"watch_id": "quiet-question", "condition": "silence", "request_id": "q-open",
         "quiet_days": 4, "action": "ask", "agent_id": "a1"},
        {"watch_id": "moment", "condition": "moment", "at": DAY, "wakes": "all"},
        {"watch_id": "quota", "condition": "moment", "at": DAY, "at_source": "quota"},
        {"watch_id": "signal", "condition": "signal", "signal": "built"},
        {**ended, "watch_id": "ended", "condition": "signal", "signal": "gone", "state": "expired",
         "outcome_key": "ran_out", "outcome_values": "{}", "set_call": 104, "ended_call": 105,
         "ended_event": 5},
        {"watch_id": "script-waits", **script},
        {**ended, "watch_id": "script-came", **script, "outcome_key": "script",
         "outcome_values": '{"did":null}'},
        {**ended, "watch_id": "script-revoked", **script, "state": "cancelled",
         "outcome": "the owner revoked the script", "outcome_key": "script_revoked",
         "outcome_values": "{}"},
    ):  # fmt: skip
        conn.execute(insert, {**waits, **watch})
    conn.executemany(
        "INSERT INTO watch_script_runs(watch_id, every_minutes, timeout_seconds, next_at, ran_at,"
        " result, output, errors) VALUES(?,?,?,?,?,?,?,?)",
        [
            ("script-waits", 15, 60, DAY, "2030-03-04T11:00:00Z", '{"exit":1}', "not yet", 2),
            ("script-came", 5, 30, DAY, AT, '{"exit":0}', "ok", 0),
            ("script-revoked", 5, 30, DAY, None, None, None, 0),
        ],
    )


class ConditionsMigrationTests(unittest.TestCase):
    def setUp(self) -> None:
        home = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(home.cleanup)
        self.path = os.path.join(home.name, "valkama.sqlite3")
        self.enterContext(
            mock.patch.dict(
                os.environ,
                {"VALKAMA_DB": self.path, "USERPROFILE": home.name, "HOME": home.name},
            )
        )
        schema25.build(self.path, fixture=FIXTURE, version=36)
        with contextlib.closing(sqlite3.connect(self.path)) as conn:
            self.assertEqual(DIGEST, declaration_digest(conn))
            _seed_items(conn)
            _seed_watches(conn)
            conn.commit()

    def rows(self, sql: str, path: str | None = None) -> list[tuple]:
        with store.read_only(path or self.path) as conn:
            return [tuple(row) for row in conn.execute(sql)]

    def by_id(self, sql: str) -> dict[str, dict[str, object]]:
        """Whole rows by their first column, each value by its column's name."""

        with store.read_only(self.path) as conn:
            found = conn.execute(sql)
            names = [column[0] for column in found.description]
            return {str(row[0]): dict(zip(names, row, strict=True)) for row in found}

    def test_every_watch_keeps_its_row_and_its_condition_as_parameters(self) -> None:
        kept = f"SELECT {KEPT} FROM work_item_watches ORDER BY rowid"
        before = self.rows(kept)
        self.assertEqual(list(PARAMS), [row[0] for row in before])

        report = store.migrate_release_3_2(self.path)

        self.assertEqual({"from": 36, "to": store.STORE_SCHEMA_VERSION}, report["schema"])
        self.assertEqual(
            ["rows-before", "conditions"],
            [step["name"] for step in report["steps"] if step["needed"]],
        )
        self.assertTrue(all(check["passed"] for check in report["postconditions"]))
        self.assertEqual(before, self.rows(kept))
        self.assertEqual(
            PARAMS,
            {
                watch: json.loads(params)
                for watch, params in self.rows("SELECT watch_id, params FROM work_item_watches")
            },
        )

    def test_a_watch_a_script_ran_for_keeps_how_its_last_run_went_and_is_not_run(self) -> None:
        store.migrate_release_3_2(self.path)
        checked = {
            row[0]: (None if row[1] is None else json.loads(row[1]), *row[2:])
            for row in self.rows(
                "SELECT watch_id, seen, checked_at, check_failures, next_check_at"
                " FROM work_item_watches WHERE condition = 'script'"
            )
        }
        self.assertEqual(
            {
                "script-waits": ({"exit": 1, "output": "not yet"}, "2030-03-04T11:00:00Z", 2, None),
                "script-came": ({"exit": 0, "output": "ok"}, AT, 0, None),
                "script-revoked": (None, None, 0, None),
            },
            checked,
        )
        with contextlib.closing(store.connect(self.path)) as conn:
            card = {
                watch["watch_id"]: watch
                for watch in service.get_work_item(conn, "MAIN-1")["watches"]
            }
        self.assertEqual("waiting", card["script-waits"]["state"])
        self.assertIn("check.py --fast", card["script-waits"]["condition"])

    def test_the_approvals_go_and_what_was_said_of_them_stays_as_text(self) -> None:
        events = self.rows("SELECT * FROM work_item_events ORDER BY id")
        questions = self.by_id("SELECT * FROM work_item_requests ORDER BY request_id")

        store.migrate_release_3_2(self.path)

        self.assertEqual(
            [("watch_runner",)],
            self.rows("SELECT name FROM sqlite_master WHERE type='table' AND name GLOB 'watch_*'"),
        )
        now = self.by_id("SELECT * FROM work_item_requests ORDER BY request_id")
        self.assertTrue(now["q-asked"].pop("resolved_at"), "when it was withdrawn")
        del questions["q-asked"]["resolved_at"]
        no_key = {"prompt_key": None, "prompt_values": None}
        self.assertEqual(
            {
                "q-asked": {
                    **questions["q-asked"],
                    **no_key,
                    "status": "expired",
                    "expired_reason": "withdrawn",
                    "revision": 5,
                },
                "q-open": questions["q-open"],
                "q-said": {**questions["q-said"], **no_key},
            },
            now,
        )
        self.assertEqual(
            [
                ("ended", "ran_out", "{}"),
                ("script-came", "script", '{"did":null}'),
                ("script-revoked", None, None),
            ],
            self.rows(
                "SELECT watch_id, outcome_key, outcome_values FROM work_item_watches"
                " WHERE state <> 'waiting' ORDER BY watch_id"
            ),
        )
        self.assertEqual(events, self.rows("SELECT * FROM work_item_events ORDER BY id"))

    def test_put_off_work_keeps_the_acceptance_it_had_and_no_act_of_its_own(self) -> None:
        old = f"SELECT {PUT_OFF_KEPT} FROM work_item_deferrals ORDER BY rowid"
        before = self.rows(old)
        self.assertEqual(len(PUT_OFF) + 1 + len(OTHER_CONDITIONS), len(before))

        report = store.migrate_release_3_2(self.path)

        self.assertEqual(before, self.rows(old))
        found = {
            item: (basis, at)
            for item, basis, at in self.rows(
                "SELECT work_item_id, accepted_basis, accepted_at FROM work_item_deferrals"
            )
        }
        self.assertEqual(
            {
                **{f"i{n}": basis for n, (_, basis) in PUT_OFF.items()},
                "i20": "migrated",
                **{f"i{n}": None for n in OTHER_CONDITIONS},
            },
            {item: basis for item, (basis, _) in found.items()},
        )
        # The time is the event's that recorded it, or of the first move that needed it.
        self.assertEqual("2030-03-04T10:01:00Z", found["i10"][1])
        self.assertEqual("2030-03-04T10:02:00Z", found["i13"][1])
        self.assertEqual("2030-03-04T10:01:00Z", found["i16"][1])
        self.assertEqual(
            [(None, None, None, None, 0)],
            self.rows(
                "SELECT DISTINCT then_action, then_call, condition, params, check_failures"
                " FROM work_item_deferrals"
            ),
        )
        [step] = [step for step in report["steps"] if step["name"] == "conditions"]
        self.assertEqual({"put_off": 14, "accepted": 8}, step["result"]["put_offs"])

    def test_carried_put_offs_come_back_by_the_rule_they_were_put_off_under(self) -> None:
        """Under goals all accepted the owner is asked and the item stays put off; any other
        goes to triage, whether or not it had been accepted."""

        store.migrate_release_3_2(self.path)
        with (
            contextlib.closing(store.connect(self.path)) as conn,
            mock.patch.object(leases, "utc_now", lambda: CAME),
        ):
            service.return_due(conn)
            conn.commit()
        stands = dict(
            self.rows(
                "SELECT work_item_id, state_id FROM work_items WHERE number BETWEEN 10 AND 19"
            )
        )
        self.assertEqual({f"i{number}" for number in PUT_OFF}, set(stands))
        self.assertEqual("deferred", stands.pop("i11"))
        self.assertEqual({"triage"}, set(stands.values()))
        self.assertEqual(
            [("i11",)],
            self.rows(
                "SELECT work_item_id FROM work_item_requests WHERE purpose = 'return'"
                " AND status = 'pending'"
            ),
        )

    def test_the_recovery_point_gives_schema_36_back_with_its_scripts(self) -> None:
        tables = ("work_item_watches", "work_item_deferrals", "watch_scripts", "watch_script_runs")

        def held(path: str) -> list[list[tuple]]:
            return [self.rows(f"SELECT * FROM {table} ORDER BY 1", path) for table in tables]

        before = held(self.path)
        point = store.migrate_release_3_2(self.path)["recovery_point"]
        self.assertIn("pre3.2", os.path.basename(point))
        restored = self.path + "-restored"
        shutil.copyfile(point, restored)
        self.assertEqual("3.2 at schema 36", store.store_generation(restored))
        self.assertEqual([(36,)], self.rows("PRAGMA user_version", restored))
        self.assertEqual(before, held(restored))
        self.assertEqual("migrated", store.migrate_release_3_2(restored)["status"])
        self.assertEqual("current", store.migrate_release_3_2(restored)["status"])

    def test_a_step_that_fails_leaves_the_store_as_schema_36_left_it(self) -> None:
        with contextlib.closing(sqlite3.connect(self.path)) as conn:
            before = store.store_backups.logical_identity(conn)
        with (
            mock.patch(
                "server.planning.conditions_migration.prior_acceptance",
                side_effect=sqlite3.OperationalError("no history"),
            ),
            self.assertRaises(store_steps.RunFailedError),
        ):
            store.migrate_release_3_2(self.path)
        with store.read_only(self.path) as conn:
            self.assertEqual(before, store.store_backups.logical_identity(conn))
        self.assertEqual("3.2 at schema 36", store.store_generation(self.path))

    def test_a_schema_36_stamp_without_its_declaration_is_refused_before_a_backup(self) -> None:
        with contextlib.closing(sqlite3.connect(self.path)) as conn:
            conn.execute("DROP TABLE watch_script_runs")
        with self.assertRaisesRegex(sqlite3.OperationalError, "schema-36 declaration"):
            store.migrate_release_3_2(self.path)
        self.assertFalse(os.path.exists(os.path.join(os.path.dirname(self.path), "backups")))


if __name__ == "__main__":
    unittest.main()
