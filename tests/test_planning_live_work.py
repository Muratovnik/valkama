"""Which items of a space an agent is at work on now, as the read model says.

The rule under test, from `live_work`: an item takes the strongest state of the
sessions behind it (its claim, its open steps) and of the attempts running on
it. A session that is not active, or silent past the lease period, stands for
nothing; one silent past a day is `quiet`; one with a turn of its own running, or
with a subagent running since it really last started, is at work; any other is
`waiting`, `long` once silent past `WAITING_LONG`, and a compacted context is no
start or event. A turn runs when a prompt is the last of the session's events that
open or end one and its transcript was written within `TURN_SILENT`; a notice stops
it until the transcript is written again, and the session `asks` meanwhile. A session whose own turn runs makes one
item `working`: of those it holds, the one its own write named last, and holding
none, the one it wrote to since its last prompt. A live subagent makes `working` one
item: the one it wrote to last since it last started, else one it holds an open step of,
else the first its packet and then its label names by number while that item is in work or
its session holds it, else the one item its session holds. A session's other items are `held`. A live subagent is an active row started
since the session really started, not silent past `SUBAGENT_SILENT` by its transcript.

Every case reads `planning_payload`, so the key is checked where views take it.
Hook events go through the real ingest path and claims through the real write
path under a bound identity. The clock is `leases.utc_now`, set years ahead, so
every event the cases record is newer than the moment a claim call touched its
session and applies to the row.
"""

from __future__ import annotations

import io
import json
import os
import sqlite3
import tempfile
import unittest
import uuid
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from unittest import mock

from server import store
from server.hooks import entry, ingest, normalize
from server.http_surface import EventFrames
from server.planning import calls, leases, live_work, participation, service, views
from tests.planning_fixtures import bulk_items

NOW = datetime(2030, 1, 1, 12, 0, 0, tzinfo=UTC)
SPACE = "LW"
#: The common quiet period of a lease on a store with no setting: three days.
LEASE_PERIOD = timedelta(days=3)


def ago(**delta: float) -> str:
    """A hook's time: `delta` before the clock, with the milliseconds a hook sends."""

    return (NOW - timedelta(**delta)).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def second(**delta: float) -> str:
    """A session row's time: `delta` before the clock, to the second."""

    return (NOW - timedelta(**delta)).strftime("%Y-%m-%dT%H:%M:%SZ")


def confirmed(session: str, agent: str | None = None) -> calls.Identity:
    return calls.Identity(
        state=calls.CONFIRMED,
        source=calls.CLAUDE_HOOK,
        session_id=session,
        agent_id=agent,
        agent_type="Explore" if agent else None,
        tool_use_id="t",
        client="claude",
    )


class LiveWorkCase(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        environment = mock.patch.dict(
            os.environ, {"VALKAMA_DB": os.path.join(directory.name, "valkama.sqlite3")}
        )
        environment.start()
        self.addCleanup(environment.stop)
        clock = mock.patch.object(leases, "utc_now", return_value=NOW)
        clock.start()
        self.addCleanup(clock.stop)
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        service.create_planning_space(self.conn, name="Live", key=SPACE)
        self._uid = 0

    # -- what the cases are made of --------------------------------------------

    def item(self, steps: list[str] | None = None) -> str:
        created = service.create_work_item(self.conn, space=SPACE, title="Work")
        if steps:
            service.set_checklist(self.conn, created["reference"], steps)
        return str(created["reference"])

    def identity(self, reference: str) -> str:
        return str(service.get_work_item(self.conn, reference)["work_item_id"])

    def hook(
        self,
        session: str,
        event: str,
        when: str,
        agent: str | None = None,
        *,
        delivery: str = "direct",
        **fields: object,
    ) -> None:
        """One client hook through the real ingest path; `fields` go in as the input does."""

        self._uid += 1
        payload: dict[str, object] = {"session_id": session, **fields}
        if agent is not None:
            payload["agent_id"] = agent
        record = normalize.lifecycle_event(
            "claude",
            event,
            payload,
            event_uid=f"00000000-0000-4000-8000-{self._uid:012d}",
            occurred_at=when,
        )
        assert record is not None
        ingest.record(self.conn, record, delivery=delivery)

    def claim(self, reference: str, session: str, agent: str | None = None) -> None:
        with calls.bind(confirmed(session, agent), "claim_work_item"):
            service.claim_work_item(self.conn, reference)

    def hold_step(self, reference: str, session: str | None, agent: str | None = None) -> None:
        (step, *_) = service.get_work_item(self.conn, reference)["checklist"]
        if session is None:
            service.claim_checklist_item(self.conn, reference, step["id"], author="user")
            return
        with calls.bind(confirmed(session, agent), "claim_work_item_checklist_item"):
            service.claim_checklist_item(self.conn, reference, step["id"])

    def comment(self, reference: str, session: str, agent: str | None = None) -> None:
        with calls.bind(confirmed(session, agent), "comment_work_item"):
            service.comment_work_item(self.conn, reference, "a note")

    def seen(self, session: str, when: str) -> None:
        self.conn.execute("UPDATE sessions SET last_seen = ? WHERE id = ?", (when, session))

    def attempt(self, reference: str, status: str) -> None:
        self.conn.execute(
            "INSERT INTO executions(execution_id, work_item_id, client_family, role,"
            " environment, expected_effect, status) VALUES (?,?,?,?,?,?,?)",
            (str(uuid.uuid4()), self.identity(reference), "claude", "r", "e", "x", status),
        )

    def live(self) -> dict[str, dict]:
        return views.planning_payload(self.conn, space=SPACE)["live_work"]

    def state_of(self, reference: str) -> dict | None:
        return self.live().get(self.identity(reference))


def _session() -> str:
    return str(uuid.uuid4())


#: One case per row: what happened to a fresh item, and what the map says of it.
#: Each builder takes the case and the item's reference.
_Build = Callable[[LiveWorkCase, str], None]


def _claimed_then(*events: str, agent_events: tuple[str, ...] = ()) -> _Build:
    """A claim by one session, then its own lifecycle events, a minute apart, oldest first."""

    def build(case: LiveWorkCase, reference: str) -> None:
        session = _session()
        case.claim(reference, session)
        for index, event in enumerate(events):
            case.hook(session, event, ago(minutes=(len(events) - index) * 10))
        for event in agent_events:
            case.hook(session, event, ago(minutes=1), agent="a1")

    return build


def _noticed(notification_type: str) -> _Build:
    """A claim, a prompt, then a notice of this type in the same turn, ten minutes later."""

    def build(case: LiveWorkCase, reference: str) -> None:
        session = _session()
        case.claim(reference, session)
        case.hook(session, "user-prompt-submit", ago(minutes=20))
        case.hook(session, "notification", ago(minutes=10), notification_type=notification_type)

    return build


def _written_after_the_prompt(agent: str | None = None) -> _Build:
    """A claim, a prompt, then a comment by the session or by one of its subagents."""

    def build(case: LiveWorkCase, reference: str) -> None:
        session = _session()
        case.claim(reference, session)
        case.hook(session, "session-start", ago(minutes=20))
        case.hook(session, "user-prompt-submit", ago(minutes=10))
        case.comment(reference, session, agent)

    return build


def _written_beside_waiting(case: LiveWorkCase, reference: str) -> None:
    """A claim taken after one session's prompt, and a step another holds after its turn."""

    claimer, stepper = _session(), _session()
    case.hook(claimer, "user-prompt-submit", ago(minutes=12))
    case.claim(reference, claimer)
    case.hold_step(reference, stepper)
    case.hook(stepper, "user-prompt-submit", ago(minutes=20))
    case.hook(stepper, "stop", ago(minutes=10))


def _silent_for(delta: timedelta, last: str) -> _Build:
    def build(case: LiveWorkCase, reference: str) -> None:
        session = _session()
        case.claim(reference, session)
        case.hook(session, "session-start", ago(minutes=30))
        case.hook(session, last, ago(minutes=20))
        case.seen(session, (NOW - delta).strftime("%Y-%m-%dT%H:%M:%SZ"))

    return build


def _subagent(started_after_restart: bool) -> _Build:
    def build(case: LiveWorkCase, reference: str) -> None:
        session = _session()
        case.claim(reference, session)
        case.hook(session, "session-start", ago(minutes=50))
        if started_after_restart:
            case.hook(session, "session-start", ago(minutes=40))
            case.hook(session, "subagent-start", ago(minutes=30), agent="a1")
        else:
            case.hook(session, "subagent-start", ago(minutes=40), agent="a1")
            case.hook(session, "session-start", ago(minutes=30))
        case.hook(session, "stop", ago(minutes=10))

    return build


def _subagent_across(source: str | None, *, turn_ended: bool = True) -> _Build:
    """A subagent of a session in a turn, then a session start with this `source`."""

    def build(case: LiveWorkCase, reference: str) -> None:
        session = _session()
        case.claim(reference, session)
        case.hook(session, "session-start", ago(minutes=50), source="startup")
        case.hook(session, "user-prompt-submit", ago(minutes=45))
        case.hook(session, "subagent-start", ago(minutes=40), agent="a1")
        if turn_ended:
            case.hook(session, "stop", ago(minutes=35))
        case.hook(session, "session-start", ago(minutes=30), source=source)

    return build


def _compacted_in_a_turn(case: LiveWorkCase, reference: str) -> None:
    """A context compacted while a turn runs: the turn goes on, and no prompt follows."""

    session = _session()
    case.claim(reference, session)
    case.hook(session, "session-start", ago(minutes=50), source="startup")
    case.hook(session, "user-prompt-submit", ago(minutes=14))
    case.hook(session, "pre-compact", ago(minutes=11))
    case.hook(session, "session-start", ago(minutes=10), source="compact")


def _compacted_after_a_turn(case: LiveWorkCase, reference: str) -> None:
    """A context compacted while nothing runs: the session goes on waiting."""

    session = _session()
    case.claim(reference, session)
    case.hook(session, "session-start", ago(minutes=50), source="startup")
    case.hook(session, "user-prompt-submit", ago(minutes=40))
    case.hook(session, "stop", ago(minutes=35))
    case.hook(session, "session-start", ago(minutes=30), source="compact")


def _started_again_since_a_restart(case: LiveWorkCase, reference: str) -> None:
    """A subagent continued after a restart: its row keeps its first start, and runs."""

    session = _session()
    case.claim(reference, session)
    case.hook(session, "session-start", ago(minutes=50), source="startup")
    case.hook(session, "subagent-start", ago(minutes=45), agent="a1")
    case.hook(session, "subagent-stop", ago(minutes=44), agent="a1")
    case.hook(session, "session-start", ago(minutes=40), source="resume")
    case.hook(session, "subagent-start", ago(minutes=30), agent="a1")
    case.hook(session, "stop", ago(minutes=10))


def _step_held_by_a_subagent(*, stopped: bool) -> _Build:
    """Its step taken before the prompt, so only the holder can make it move."""

    def build(case: LiveWorkCase, reference: str) -> None:
        session = _session()
        case.hook(session, "session-start", ago(minutes=30))
        case.hook(session, "subagent-start", ago(minutes=25), agent="a1")
        case.hold_step(reference, session, agent="a1")
        if stopped:
            case.hook(session, "subagent-stop", ago(minutes=15), agent="a1")
        case.hook(session, "user-prompt-submit", ago(minutes=10))

    return build


def _held_beside_written(case: LiveWorkCase, reference: str) -> None:
    """A claim of a session that stands on another item, and a step one at work holds."""

    claimer, stepper = _session(), _session()
    other = case.item()
    case.claim(reference, claimer)
    case.claim(other, claimer)
    case.hook(claimer, "user-prompt-submit", ago(minutes=12))
    case.comment(other, claimer)
    case.hook(stepper, "user-prompt-submit", ago(minutes=10))
    case.hold_step(reference, stepper)


def _step_held_by_a_person(case: LiveWorkCase, reference: str) -> None:
    case.hold_step(reference, None)


def _two_sessions(first_quiet: bool, second_event: str) -> _Build:
    """A claim by one session and a step by another."""

    def build(case: LiveWorkCase, reference: str) -> None:
        claimer, stepper = _session(), _session()
        case.claim(reference, claimer)
        case.hook(claimer, "session-start", ago(minutes=30))
        case.hook(claimer, "stop", ago(minutes=25))
        if first_quiet:
            case.seen(claimer, second(days=2))
        case.hold_step(reference, stepper)
        case.hook(stepper, "session-start", ago(minutes=20))
        case.hook(stepper, second_event, ago(minutes=10))

    return build


def _two_quiet(case: LiveWorkCase, reference: str) -> None:
    claimer, stepper = _session(), _session()
    case.claim(reference, claimer)
    case.hold_step(reference, stepper)
    case.seen(claimer, second(days=3))
    case.seen(stepper, second(days=2))


def _session_marked(status: str) -> _Build:
    def build(case: LiveWorkCase, reference: str) -> None:
        session = _session()
        case.claim(reference, session)
        case.hook(session, "user-prompt-submit", ago(minutes=10))
        case.conn.execute("UPDATE sessions SET status = ? WHERE id = ?", (status, session))

    return build


def _session_without_a_row(case: LiveWorkCase, reference: str) -> None:
    session = _session()
    case.claim(reference, session)
    case.conn.execute("DELETE FROM sessions WHERE id = ?", (session,))


def _claim_nobody_confirmed(case: LiveWorkCase, reference: str) -> None:
    service.claim_work_item(case.conn, reference, author="someone")


def _attempt(status: str) -> _Build:
    def build(case: LiveWorkCase, reference: str) -> None:
        case.attempt(reference, status)

    return build


def _unheld_comment(*events: str, comment_after: int) -> _Build:
    """A session that holds nothing here comments on the item among its own events.

    `comment_after` is how many of `events` come before the comment.
    """

    def build(case: LiveWorkCase, reference: str) -> None:
        session = _session()
        for index, event in enumerate(events):
            if index == comment_after:
                case.comment(reference, session)
            case.hook(session, event, ago(minutes=(len(events) - index) * 10))
        if comment_after >= len(events):
            case.comment(reference, session)

    return build


def _nothing(_case: LiveWorkCase, _reference: str) -> None:
    pass


WORKING = {"state": "working"}
HELD = {"state": "held"}
WAITING = {"state": "waiting", "long": False, "asks": False}
WAITING_LONG = {"state": "waiting", "long": True, "asks": False}


def ask_state(reason: str, at: str) -> dict:
    return {"state": "waiting", "long": False, "asks": True, "wait_reason": reason, "asked_at": at}


CASES: list[tuple[str, list[str] | None, _Build, dict | None]] = [
    (
        "a claim taken before the prompt",
        None,
        _claimed_then("session-start", "user-prompt-submit"),
        WORKING,
    ),
    ("a comment after the prompt", None, _written_after_the_prompt(), WORKING),
    ("a subagent's comment after the prompt", None, _written_after_the_prompt("a1"), WORKING),
    (
        "a comment on an item nobody holds, after the prompt",
        None,
        _unheld_comment("session-start", "user-prompt-submit", comment_after=2),
        WORKING,
    ),
    (
        "a comment on an item nobody holds, before the prompt",
        None,
        _unheld_comment("session-start", "user-prompt-submit", comment_after=1),
        None,
    ),
    (
        "a comment on an item nobody holds, then the turn ended",
        None,
        _unheld_comment("user-prompt-submit", "stop", comment_after=1),
        None,
    ),
    ("a claim after the turn ended", None, _claimed_then("user-prompt-submit", "stop"), WAITING),
    (
        "a claim after a notification with no type",
        None,
        _claimed_then("user-prompt-submit", "notification"),
        ask_state("unknown", second(minutes=10)),
    ),
    (
        "a claim after a permission prompt",
        None,
        _noticed("permission_prompt"),
        ask_state("permission", second(minutes=10)),
    ),
    (
        "a claim after an elicitation",
        None,
        _noticed("elicitation_dialog"),
        ask_state("question", second(minutes=10)),
    ),
    (
        "a claim after an elicitation by URL",
        None,
        _noticed("elicitation_url_dialog"),
        ask_state("question", second(minutes=10)),
    ),
    (
        "a claim after a paused task's notice",
        None,
        _noticed("quota_auto_resume_stale"),
        ask_state("quota", second(minutes=10)),
    ),
    ("a claim after an idle prompt", None, _noticed("idle_prompt"), WORKING),
    ("a claim after a sign-in", None, _noticed("auth_success"), WORKING),
    ("a claim after a task continued", None, _noticed("quota_auto_resume_fired"), WORKING),
    ("a claim after a notice of a type not known", None, _noticed("brand_new_type"), WORKING),
    (
        "a resumed session with a claim and no prompt",
        None,
        _claimed_then("user-prompt-submit", "stop", "session-start"),
        WAITING,
    ),
    (
        "a subagent's own stop after its parent's prompt",
        None,
        _claimed_then(
            "session-start",
            "user-prompt-submit",
            agent_events=("subagent-start", "subagent-stop", "stop"),
        ),
        WORKING,
    ),
    ("a waiting session with a subagent started since", None, _subagent(True), WORKING),
    ("a waiting session with a subagent from before a restart", None, _subagent(False), WAITING),
    ("a subagent across a compaction", None, _subagent_across("compact"), WORKING),
    ("a subagent across a startup", None, _subagent_across("startup"), WAITING),
    ("a subagent across a resume", None, _subagent_across("resume"), WAITING),
    ("a subagent across a clear", None, _subagent_across("clear"), WAITING),
    ("a subagent across a fork", None, _subagent_across("fork"), WAITING),
    ("a subagent across a start with no source", None, _subagent_across(None), WAITING),
    ("a turn across a compaction", None, _compacted_in_a_turn, WORKING),
    ("a turn over, then a compaction", None, _compacted_after_a_turn, WAITING),
    ("a subagent started again since a restart", None, _started_again_since_a_restart, WORKING),
    ("a step a subagent holds", ["step"], _step_held_by_a_subagent(stopped=False), WORKING),
    ("a step a stopped subagent left", ["step"], _step_held_by_a_subagent(stopped=True), HELD),
    ("an attempt running with no session", None, _attempt("running"), WORKING),
    ("an attempt starting", None, _attempt("starting"), WORKING),
    ("an attempt that finished", None, _attempt("complete"), None),
    (
        "silent exactly a day, after a prompt",
        None,
        _silent_for(timedelta(days=1), "user-prompt-submit"),
        WAITING_LONG,
    ),
    (
        "silent exactly a day, after a stop",
        None,
        _silent_for(timedelta(days=1), "stop"),
        WAITING_LONG,
    ),
    (
        "silent a day and a second",
        None,
        _silent_for(timedelta(days=1, seconds=1), "user-prompt-submit"),
        {"state": "quiet", "quiet_since": second(days=1, seconds=1)},
    ),
    (
        "silent exactly the lease period",
        None,
        _silent_for(LEASE_PERIOD, "user-prompt-submit"),
        {"state": "quiet", "quiet_since": second(days=3)},
    ),
    (
        "silent the lease period and a second",
        None,
        _silent_for(LEASE_PERIOD + timedelta(seconds=1), "user-prompt-submit"),
        None,
    ),
    ("working beside quiet", ["step"], _two_sessions(True, "user-prompt-submit"), WORKING),
    ("waiting beside quiet", ["step"], _two_sessions(True, "stop"), WAITING),
    ("waiting beside working", ["step"], _two_sessions(False, "user-prompt-submit"), WORKING),
    ("held beside working", ["step"], _held_beside_written, WORKING),
    ("working beside waiting", ["step"], _written_beside_waiting, WORKING),
    (
        "two quiet sessions",
        ["step"],
        _two_quiet,
        {"state": "quiet", "quiet_since": second(days=2)},
    ),
    ("a session that ended", None, _session_marked("ended"), None),
    ("a session that failed", None, _session_marked("failed"), None),
    ("a session with no row", None, _session_without_a_row, None),
    ("a claim no session confirmed", None, _claim_nobody_confirmed, None),
    ("a step a person holds", ["step"], _step_held_by_a_person, None),
    ("nothing at all", None, _nothing, None),
]


class RuleTests(LiveWorkCase):
    def test_each_case_reads_as_the_rule_says(self) -> None:
        built = []
        for _name, steps, build, _expected in CASES:
            reference = self.item(steps)
            build(self, reference)
            built.append(reference)
        found = self.live()
        for (name, _steps, _build, expected), reference in zip(CASES, built, strict=True):
            with self.subTest(name):
                self.assertEqual(expected, found.get(self.identity(reference)))

    def test_a_finished_step_stands_for_nobody(self) -> None:
        reference = self.item(["step"])
        session = _session()
        self.hold_step(reference, session)
        self.hook(session, "user-prompt-submit", ago(minutes=2))
        self.assertEqual(WORKING, self.state_of(reference), "the one item its session holds")
        (step,) = service.get_work_item(self.conn, reference)["checklist"]
        with calls.bind(confirmed(session), "tick_work_item_checklist_item"):
            service.tick_checklist_item(self.conn, reference, step["id"])
        self.assertEqual(WORKING, self.state_of(reference), "the tick is a write of this turn")
        self.hook(session, "user-prompt-submit", ago(minutes=1))
        self.assertIsNone(self.state_of(reference), "the next turn finds nothing behind it")

    def test_one_session_moves_the_item_it_wrote_to_and_holds_the_other(self) -> None:
        written, other = self.item(), self.item()
        session = _session()
        self.claim(written, session)
        self.claim(other, session)
        self.hook(session, "user-prompt-submit", ago(minutes=10))
        self.comment(written, session)
        self.assertEqual(WORKING, self.state_of(written))
        self.assertEqual(HELD, self.state_of(other))
        self.hook(session, "stop", ago(minutes=5))
        self.assertEqual((WAITING, WAITING), (self.state_of(written), self.state_of(other)))
        self.hook(session, "user-prompt-submit", ago(minutes=1))
        self.assertEqual(
            (WORKING, HELD),
            (self.state_of(written), self.state_of(other)),
            "a new prompt finds it where it last wrote",
        )
        self.comment(other, session)
        self.assertEqual(
            (HELD, WORKING),
            (self.state_of(written), self.state_of(other)),
            "it stands on one item, the one it wrote to last",
        )

    def test_the_map_follows_the_items_order(self) -> None:
        references = [self.item() for _ in range(3)]
        for reference in reversed(references):
            self.attempt(reference, "running")
        self.assertEqual([self.identity(reference) for reference in references], list(self.live()))

    def test_a_space_with_no_live_session_reads_no_lifecycle(self) -> None:
        reference = self.item()
        session = _session()
        self.claim(reference, session)
        self.seen(session, second(days=2))
        statements: list[str] = []
        self.conn.set_trace_callback(statements.append)
        self.addCleanup(self.conn.set_trace_callback, None)
        found = live_work.placed(
            self.conn,
            [service.get_work_item(self.conn, reference)],
            settings=participation.load(self.conn),
        ).live
        self.assertEqual(
            {"state": "quiet", "quiet_since": second(days=2)}, found[self.identity(reference)]
        )
        self.assertFalse(any("session_start" in statement for statement in statements))

    def test_no_items_and_no_space_read_an_empty_map(self) -> None:
        self.assertEqual(
            {}, live_work.placed(self.conn, [], settings=participation.load(self.conn)).live
        )
        self.conn.execute("DELETE FROM planning_spaces")
        self.assertEqual({}, views.planning_payload(self.conn)["live_work"])

    def test_a_session_is_live_within_the_common_quiet_period_not_its_spaces(self) -> None:
        reference = self.item()
        _silent_for(timedelta(days=4), "user-prompt-submit")(self, reference)
        self.assertIsNone(self.state_of(reference), "past the three days of a store with none")
        # A session works in several spaces: its space's own period is not its own.
        space = str(service.get_planning_space(self.conn, SPACE)["planning_space_id"])
        participation.write_value(self.conn, space, "lease_quiet_days", 5)
        self.assertIsNone(self.state_of(reference))
        participation.write_value(self.conn, None, "lease_quiet_days", 5)
        self.assertEqual(
            {"state": "quiet", "quiet_since": second(days=4)},
            self.state_of(reference),
            "within the common five days",
        )


class SubagentWorkTests(LiveWorkCase):
    """What a coordinator's live subagent is seen working on, whatever its parent's turn does."""

    def coordinator(self, *held: str) -> str:
        """A session holding these items, whose turn has ended."""

        session = _session()
        for reference in held:
            self.claim(reference, session)
        self.hook(session, "session-start", ago(minutes=59), source="startup")
        self.hook(session, "user-prompt-submit", ago(minutes=58))
        self.hook(session, "stop", ago(minutes=4))
        return session

    def subagent(self, session: str, agent: str, label: str = "") -> None:
        """A subagent running since three minutes ago, named by its launch when `label` says."""

        self.hook(session, "subagent-start", ago(minutes=3), agent=agent)
        if label:
            self.hook(
                session,
                "post-tool-use",
                ago(minutes=3),
                tool_name="Agent",
                tool_response={"agentId": agent},
                tool_input={"description": label},
            )

    def wake(self, session: str) -> None:
        """A subagent's notice wakes the coordinator: a new prompt, and its turn ends again."""

        self.hook(session, "user-prompt-submit", ago(minutes=1))
        self.hook(session, "stop", ago(seconds=30))

    def test_what_a_subagent_wrote_moves_past_its_parents_next_prompt(self) -> None:
        reference = self.item()
        session = self.coordinator(reference)
        self.subagent(session, "a1")
        self.comment(reference, session, "a1")
        self.wake(session)
        self.assertEqual(WORKING, self.state_of(reference))
        self.hook(session, "user-prompt-submit", ago(seconds=10))
        self.assertEqual(WORKING, self.state_of(reference), "in a turn of its parent as well")

    def test_what_a_subagent_wrote_stops_moving_when_it_stops(self) -> None:
        reference = self.item()
        session = self.coordinator(reference, self.item())
        self.subagent(session, "a1")
        self.subagent(session, "a2")
        self.comment(reference, session, "a1")
        self.hook(session, "subagent-stop", ago(seconds=50), agent="a1")
        self.wake(session)
        self.assertEqual(HELD, self.state_of(reference), "a2 runs and is not seen on it")

    def test_a_write_counts_from_the_subagents_last_start(self) -> None:
        reference = self.item()
        session = self.coordinator(reference, self.item())
        self.subagent(session, "a1")
        self.comment(reference, session, "a1")
        self.hook(session, "subagent-stop", ago(minutes=2), agent="a1")
        self.wake(session)
        self.hook(session, "subagent-start", ago(seconds=20), agent="a1")
        self.assertEqual(HELD, self.state_of(reference), "started again for something else")
        self.comment(reference, session, "a1")
        self.assertEqual(WORKING, self.state_of(reference))

    def test_a_step_a_subagent_holds_moves_past_its_parents_next_prompt(self) -> None:
        reference = self.item(["step"])
        session = self.coordinator(reference)
        self.subagent(session, "a1")
        self.hold_step(reference, session, agent="a1")
        self.wake(session)
        self.assertEqual(WORKING, self.state_of(reference))

    def test_a_label_moves_the_first_item_it_names_by_number_and_no_other(self) -> None:
        first, second_named, other = self.item(), self.item(), self.item()
        session = self.coordinator(first, second_named, other)
        self.subagent(session, "a1", f"build: both of them ({first}, {second_named})")
        self.assertEqual(
            (WORKING, HELD, HELD),
            (self.state_of(first), self.state_of(second_named), self.state_of(other)),
        )

    def test_a_subagent_moves_the_one_item_it_wrote_to_last_whatever_else_points_at_it(
        self,
    ) -> None:
        named, stepped, first, last = (
            self.item(),
            self.item(["step"]),
            self.item(),
            self.item(),
        )
        session = self.coordinator(named, stepped, first, last)
        self.subagent(session, "a1", f"build {named}")
        self.hold_step(stepped, session, agent="a1")
        self.assertEqual(WORKING, self.state_of(stepped), "the step it took is its only write")
        self.comment(first, session, "a1")
        self.comment(last, session, "a1")
        self.assertEqual(
            [HELD, HELD, HELD, WORKING],
            [self.state_of(reference) for reference in (named, stepped, first, last)],
        )

    def test_a_label_names_an_item_only_by_its_exact_number(self) -> None:
        item = self.item()
        self.assertEqual("LW-1", item)
        # Holding a second item, so holding this one alone does not move it.
        session = self.coordinator(item, self.item())
        for index, label in enumerate(
            (
                "the longer number LW-12",
                "lw-1 in small letters",
                "XLW-1 of another space",
                "a file LW-1.md",
                "in code `LW-1`",
                "at http://host/LW-1",
                # Cut to the label's limit in the middle of LW-123, so it reads LW-1.
                "x" * 114 + " LW-123",
            )
        ):
            with self.subTest(label):
                agent = f"a{index}"
                self.subagent(session, agent, label)
                self.assertEqual(HELD, self.state_of(item))
                self.hook(session, "subagent-stop", ago(seconds=1), agent=agent)

    def standing_in(self, category: str) -> str:
        """An item nobody holds, in the workflow's state of this category."""

        reference = self.item()
        if category not in ("triage", "deferred"):
            # Taken and handed back, it is accepted, as an item in any other state is.
            service.claim_work_item(self.conn, reference, author="someone")
            service.claim_work_item(self.conn, reference, author="someone", release=True)
        return self.put_in(reference, category)

    def put_in(self, reference: str, category: str) -> str:
        self.conn.execute(
            "UPDATE work_items SET state_id = (SELECT s.state_id FROM workflow_states s"
            " JOIN workflows f ON f.workflow_id = s.workflow_id"
            " WHERE f.planning_space_id = work_items.planning_space_id AND s.category = ?"
            " ORDER BY s.position LIMIT 1) WHERE work_item_id = ?",
            (category, self.identity(reference)),
        )
        return reference

    def test_a_mention_moves_an_item_in_work_and_in_no_other_state(self) -> None:
        for sign in ("label", "packet"):
            for category, moves in (
                ("active", True),
                ("review", False),
                ("triage", False),
                ("deferred", False),
                ("ready", False),
                ("blocked", False),
                ("completed", False),
                ("cancelled", False),
            ):
                with self.subTest(sign=sign, category=category):
                    held, named = self.item(), self.standing_in(category)
                    session = self.coordinator(held)
                    self.subagent(session, "a1", f"like {named}" if sign == "label" else "tests")
                    if sign == "packet":
                        self.packet(session, "a1", named)
                    self.assertEqual(
                        (WORKING, HELD) if moves else (None, WORKING),
                        (self.state_of(named), self.state_of(held)),
                        "a mention passed over leaves it on its session's one item",
                    )

    def test_a_mention_moves_an_item_the_same_session_holds_in_any_state(self) -> None:
        for category in ("ready", "blocked"):
            for by in ("claim", "step", "a sibling's step"):
                with self.subTest(category=category, by=by):
                    named, other = self.item(["step"]), self.item()
                    session = self.coordinator(other, *([named] if by == "claim" else []))
                    if by != "claim":
                        sibling = "a2" if by == "a sibling's step" else None
                        self.hold_step(named, session, agent=sibling)
                    self.put_in(named, category)
                    self.subagent(session, "a1", f"build {named}")
                    self.assertEqual(WORKING, self.state_of(named))

    def test_a_label_is_read_on_past_a_mention_that_places_nobody(self) -> None:
        reviewed, worked = self.standing_in("review"), self.item()
        self.claim(worked, _session())
        session = self.coordinator(self.item(), self.item())
        self.subagent(session, "a1", f"as in {reviewed}, build {worked}")
        self.assertEqual((None, WORKING), (self.state_of(reviewed), self.state_of(worked)))

    def test_a_label_moves_nothing_once_its_subagent_stopped_or_was_cut_off(self) -> None:
        reference = self.item()
        session = self.coordinator(reference)
        self.subagent(session, "a1", f"build {reference}")
        self.assertEqual(WORKING, self.state_of(reference))
        self.hook(session, "subagent-stop", ago(seconds=50), agent="a1")
        self.assertEqual(WAITING, self.state_of(reference))
        self.hook(session, "subagent-start", ago(seconds=40), agent="a1")
        self.assertEqual(WORKING, self.state_of(reference))
        self.hook(session, "session-start", ago(seconds=20), source="resume")
        self.assertEqual(WAITING, self.state_of(reference))

    def test_a_coordinator_holding_many_moves_only_what_its_subagents_are_seen_on(self) -> None:
        references = [self.item(["step"]) for _ in range(17)]
        written, stepped, named, *others = references
        session = self.coordinator(*references)
        for agent, label in (("a1", ""), ("a2", ""), ("a3", f"build {named}"), ("a4", "tests")):
            self.subagent(session, agent, label)
        self.comment(written, session, "a1")
        self.hold_step(stepped, session, agent="a2")
        self.wake(session)
        self.assertEqual(
            (WORKING, WORKING, WORKING),
            (self.state_of(written), self.state_of(stepped), self.state_of(named)),
        )
        self.assertEqual([HELD] * 14, [self.state_of(reference) for reference in others])

    # -- a subagent with no write, step or label number, by the rest of the ladder --

    def packet(self, session: str, agent: str, reference: str) -> None:
        """What the usage reader found in that subagent's packet."""

        self.conn.execute(
            "INSERT INTO usage_runs(session_id, agent_id, client, path, packet_item)"
            " VALUES (?, ?, 'claude', 'x', ?)",
            (session, agent, self.identity(reference)),
        )

    def test_it_moves_the_one_item_its_parent_holds(self) -> None:
        reference = self.item()
        session = self.coordinator(reference)
        self.assertEqual(WAITING, self.state_of(reference))
        self.subagent(session, "a1", "tests")
        self.assertEqual(WORKING, self.state_of(reference))
        self.hook(session, "subagent-stop", ago(seconds=1), agent="a1")
        self.assertEqual(WAITING, self.state_of(reference))

    def test_two_items_held_move_neither(self) -> None:
        first, second = self.item(), self.item()
        session = self.coordinator(first, second)
        self.subagent(session, "a1", "tests")
        self.assertEqual((HELD, HELD), (self.state_of(first), self.state_of(second)))

    def test_an_item_held_in_another_space_counts_as_one_more(self) -> None:
        here = self.item()
        service.create_planning_space(self.conn, name="Far", key="FAR")
        there = service.create_work_item(self.conn, space="FAR", title="Far")
        session = self.coordinator(here)
        self.claim(str(there["reference"]), session)
        self.subagent(session, "a1", "tests")
        self.assertEqual(HELD, self.state_of(here))

    def test_the_first_number_of_its_packet_moves_that_item_whatever_the_parent_holds(self) -> None:
        first, second, third = self.item(), self.item(), self.item()
        session = self.coordinator(first, second, third)
        self.subagent(session, "a1", "tests")
        self.packet(session, "a1", second)
        self.assertEqual(
            (HELD, WORKING, HELD),
            (self.state_of(first), self.state_of(second), self.state_of(third)),
        )

    def test_a_packet_on_another_item_leaves_the_parents_only_item_still(self) -> None:
        held, other = self.item(), self.item()
        self.claim(other, _session())
        session = self.coordinator(held)
        self.subagent(session, "a1", "tests")
        self.packet(session, "a1", other)
        self.assertEqual((HELD, WORKING), (self.state_of(held), self.state_of(other)))

    def test_a_label_on_another_space_leaves_the_parents_only_item_still(self) -> None:
        held = self.item()
        service.create_planning_space(self.conn, name="Far", key="FAR")
        there = service.create_work_item(self.conn, space="FAR", title="Far")
        self.claim(str(there["reference"]), _session())
        session = self.coordinator(held)
        self.subagent(session, "a1", f"build {there['reference']}")
        self.assertEqual(HELD, self.state_of(held))

    def test_a_write_elsewhere_leaves_the_parents_only_item_still(self) -> None:
        held, other = self.item(), self.item()
        session = self.coordinator(held)
        self.subagent(session, "a1", "tests")
        self.comment(other, session, "a1")
        self.assertEqual((HELD, WORKING), (self.state_of(held), self.state_of(other)))

    def test_its_own_step_elsewhere_leaves_the_parents_only_item_still(self) -> None:
        held, stepped = self.item(), self.item(["step"])
        session = self.coordinator(held)
        self.subagent(session, "a1", "tests")
        self.hold_step(stepped, session, agent="a1")
        self.assertEqual((HELD, WORKING), (self.state_of(held), self.state_of(stepped)))


class SilentSubagentTests(LiveWorkCase):
    """A subagent row stays `active` when its agent falls, and only its transcript can tell.

    The row moves only at the agent's start and stop, so the case starts it long ago
    and says through the transcript's time how long it has really been silent.
    """

    def setUp(self) -> None:
        super().setUp()
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        self.directory = directory.name
        self.reference = self.item()
        self.session = _session()
        self.claim(self.reference, self.session)
        self.hook(
            self.session,
            "session-start",
            ago(days=2),
            source="startup",
            transcript_path=os.path.join(self.directory, f"{self.session}.jsonl"),
        )

    def started(self, **delta: float) -> None:
        """The agent started that long ago, named by the item's number; its parent's turn ended."""

        self.hook(self.session, "subagent-start", ago(**delta), agent="a1")
        self.hook(
            self.session,
            "post-tool-use",
            ago(**delta),
            tool_name="Agent",
            tool_response={"agentId": "a1"},
            tool_input={"description": f"build {self.reference}"},
        )
        self.hook(self.session, "stop", ago(seconds=30))

    def transcript_written(self, delta: timedelta) -> None:
        folder = os.path.join(self.directory, self.session, "subagents")
        os.makedirs(folder)
        path = os.path.join(folder, "agent-a1.jsonl")
        with open(path, "w", encoding="utf-8"):
            pass
        written = (NOW - delta).timestamp()
        os.utime(path, (written, written))

    def test_a_subagent_silent_for_an_hour_in_a_long_step_still_runs(self) -> None:
        self.started(hours=5)
        self.transcript_written(timedelta(hours=1))
        self.assertEqual(WORKING, self.state_of(self.reference))

    def test_a_subagent_silent_up_to_the_limit_runs_and_past_it_does_not(self) -> None:
        self.started(hours=5)
        self.transcript_written(live_work.SUBAGENT_SILENT)
        self.assertEqual(WORKING, self.state_of(self.reference))
        path = os.path.join(self.directory, self.session, "subagents", "agent-a1.jsonl")
        written = (NOW - live_work.SUBAGENT_SILENT - timedelta(seconds=1)).timestamp()
        os.utime(path, (written, written))
        self.assertEqual(WAITING, self.state_of(self.reference), "its parent's turn has ended")

    def test_a_recent_start_outweighs_an_old_transcript(self) -> None:
        self.started(minutes=30)
        self.transcript_written(timedelta(hours=5))
        self.assertEqual(WORKING, self.state_of(self.reference))

    def test_with_no_transcript_only_a_day_since_its_start_stops_a_subagent(self) -> None:
        self.started(hours=23)
        self.assertEqual(WORKING, self.state_of(self.reference))
        self.hook(self.session, "subagent-stop", ago(seconds=20), agent="a1")
        self.assertEqual(WAITING, self.state_of(self.reference))

    def test_with_no_transcript_a_subagent_past_a_day_does_not_run(self) -> None:
        self.started(days=1, seconds=1)
        self.assertEqual(WAITING, self.state_of(self.reference))

    def test_a_fallen_subagent_leaves_its_parents_running_turn_as_it_was(self) -> None:
        self.started(hours=5)
        self.transcript_written(timedelta(hours=3))
        # The session went on to another item, so its own turn stands there.
        other = self.item()
        self.claim(other, self.session)
        self.hook(self.session, "user-prompt-submit", ago(seconds=10))
        self.assertEqual((HELD, WORKING), (self.state_of(self.reference), self.state_of(other)))


class TurnTests(LiveWorkCase):
    """A turn left open by a client that fell, or stopped by a notice, by the transcript's time.

    The session holds one item, so a turn of its own that runs makes that item `working`.
    """

    def setUp(self) -> None:
        super().setUp()
        directory = tempfile.TemporaryDirectory(ignore_cleanup_errors=True)
        self.addCleanup(directory.cleanup)
        self.transcript = os.path.join(directory.name, "session.jsonl")
        self.reference = self.item()
        self.session = _session()
        self.claim(self.reference, self.session)
        self.hook(
            self.session,
            "session-start",
            ago(hours=6),
            source="startup",
            transcript_path=self.transcript,
        )

    def written(self, delta: timedelta) -> None:
        with open(self.transcript, "a", encoding="utf-8"):
            pass
        moment = (NOW - delta).timestamp()
        os.utime(self.transcript, (moment, moment))

    def state(self) -> dict | None:
        return self.state_of(self.reference)

    def test_a_turn_runs_up_to_the_limit_of_silence_and_past_it_does_not(self) -> None:
        self.hook(self.session, "user-prompt-submit", ago(hours=1))
        self.written(live_work.TURN_SILENT)
        self.assertEqual(WORKING, self.state())
        self.written(live_work.TURN_SILENT + timedelta(seconds=1))
        self.assertEqual(WAITING, self.state(), "its client fell, or it is in one long step")
        self.written(timedelta(seconds=5))
        self.assertEqual(WORKING, self.state(), "it wrote again, so it runs again")

    def test_a_prompt_within_the_limit_runs_whatever_the_transcript_says(self) -> None:
        self.written(timedelta(hours=3))
        self.hook(self.session, "user-prompt-submit", ago(minutes=15))
        self.assertEqual(WORKING, self.state())

    def test_with_no_transcript_file_a_turn_runs_while_the_session_is_heard_from(self) -> None:
        self.hook(self.session, "user-prompt-submit", ago(hours=3))
        self.assertEqual(WAITING, self.state(), "nothing heard since the prompt: it fell")
        self.seen(self.session, second(minutes=15))
        self.assertEqual(WORKING, self.state(), "a hook or a call of its own was heard")
        self.seen(self.session, second(minutes=15, seconds=1))
        self.assertEqual(WAITING, self.state())

    def test_a_file_from_an_earlier_turn_cannot_hide_recent_session_activity(self) -> None:
        self.hook(self.session, "user-prompt-submit", ago(hours=2))
        self.written(timedelta(hours=3))
        self.seen(self.session, second(minutes=15))
        self.assertEqual(WORKING, self.state())
        self.seen(self.session, second(minutes=15, seconds=1))
        self.assertEqual(WAITING, self.state())

    def test_a_file_from_this_turn_still_outweighs_a_later_heartbeat(self) -> None:
        self.hook(self.session, "user-prompt-submit", ago(hours=2))
        self.seen(self.session, second(minutes=1))
        for delta in (timedelta(hours=2), timedelta(hours=1)):
            with self.subTest(written=delta):
                self.written(delta)
                self.assertEqual(WAITING, self.state())

    def test_a_heartbeat_with_an_earlier_file_does_not_answer_a_notice(self) -> None:
        self.written(timedelta(hours=3))
        self.hook(self.session, "user-prompt-submit", ago(hours=2))
        self.hook(self.session, "notification", ago(minutes=5))
        self.seen(self.session, second(minutes=1))
        self.assertEqual(ask_state("unknown", second(minutes=5)), self.state())

    def test_a_notice_stops_the_turn_until_the_transcript_is_written_after_it(self) -> None:
        self.hook(self.session, "user-prompt-submit", ago(minutes=10))
        self.written(timedelta(minutes=5, seconds=6))
        self.hook(self.session, "notification", ago(minutes=5))
        self.assertEqual(
            ask_state("unknown", second(minutes=5)),
            self.state(),
            "it asks a person, and nothing was written since",
        )
        self.written(timedelta(minutes=5))
        self.assertEqual(
            ask_state("unknown", second(minutes=5)),
            self.state(),
            "written in the notice's own second",
        )
        self.written(timedelta(minutes=4))
        self.assertEqual(WORKING, self.state(), "the answer arrived and the turn went on")

    def test_a_turn_that_went_on_after_a_notice_falls_silent_like_any_other(self) -> None:
        self.hook(self.session, "user-prompt-submit", ago(hours=2))
        self.hook(self.session, "notification", ago(hours=1))
        self.written(live_work.TURN_SILENT + timedelta(seconds=1))
        self.assertEqual(WAITING, self.state(), "it went on, so it no longer asks")

    def test_a_notice_with_no_transcript_file_asks_until_the_next_prompt(self) -> None:
        self.hook(self.session, "user-prompt-submit", ago(minutes=10))
        self.hook(self.session, "notification", ago(minutes=5))
        self.assertEqual(ask_state("unknown", second(minutes=5)), self.state())
        self.hook(self.session, "user-prompt-submit", ago(minutes=1))
        self.assertEqual(WORKING, self.state())

    def test_a_notice_after_the_turn_ended_opens_none(self) -> None:
        self.hook(self.session, "user-prompt-submit", ago(minutes=10))
        self.hook(self.session, "stop", ago(minutes=5))
        self.hook(self.session, "notification", ago(minutes=4))
        self.written(timedelta(minutes=1))
        self.assertEqual(WAITING, self.state(), "its turn is over: it asks nothing")

    def test_a_session_that_asks_and_has_a_live_subagent_is_at_work(self) -> None:
        self.hook(self.session, "user-prompt-submit", ago(minutes=10))
        self.hook(self.session, "subagent-start", ago(minutes=8), agent="a1")
        self.hook(self.session, "notification", ago(minutes=5))
        self.assertEqual(WORKING, self.state(), "its subagent is on the one item it holds")

    def test_asking_outdoes_a_wait_of_the_same_length_and_no_shorter_one(self) -> None:
        reference = self.item(["step"])
        asking, done = _session(), _session()
        self.claim(reference, done)
        self.hook(done, "user-prompt-submit", ago(minutes=10))
        self.hook(done, "stop", ago(minutes=5))
        self.hold_step(reference, asking)
        self.hook(asking, "user-prompt-submit", ago(minutes=10))
        self.hook(asking, "notification", ago(minutes=5))
        self.assertEqual(ask_state("unknown", second(minutes=5)), self.state_of(reference))
        self.seen(asking, second(hours=5))
        self.assertEqual(WAITING, self.state_of(reference), "it has asked for too long")

    def test_waiting_is_long_past_four_hours_of_silence_and_not_at_them(self) -> None:
        self.hook(self.session, "user-prompt-submit", ago(hours=5))
        self.hook(self.session, "stop", ago(hours=4, minutes=30))
        self.seen(self.session, second(hours=4))
        self.assertEqual(WAITING, self.state())
        self.seen(self.session, second(hours=4, seconds=1))
        self.assertEqual(WAITING_LONG, self.state())

    def test_a_long_wait_is_weaker_than_a_short_one_and_stronger_than_quiet(self) -> None:
        reference = self.item(["step"])
        long, short, quiet = _session(), _session(), _session()
        self.claim(reference, quiet)
        self.seen(quiet, second(days=2))
        self.hold_step(reference, long)
        self.hook(long, "stop", ago(hours=5))
        self.assertEqual(WAITING_LONG, self.state_of(reference))
        other = self.item(["step"])
        self.claim(other, long)
        self.hold_step(other, short)
        self.hook(short, "stop", ago(minutes=5))
        self.assertEqual(WAITING, self.state_of(other))


def _calls(message: str, *calls: tuple[str, str]) -> tuple[str, dict]:
    """One transcript row of a message that calls these tools, each by its id."""

    parts = [{"type": "tool_use", "id": key, "name": name, "input": {}} for key, name in calls]
    return "assistant", {"id": message, "role": "assistant", "content": parts}


def _ran(call: str) -> tuple[str, dict]:
    return "user", {"role": "user", "content": [{"type": "tool_result", "tool_use_id": call}]}


class ResumeTests(LiveWorkCase):
    """A tool call after a notice that waits for a person, through the real hook entry.

    The session keeps no transcript, so nothing but its own events can say its turn
    went on: before this, a notice stopped such a turn until the next prompt.
    """

    def setUp(self) -> None:
        super().setUp()
        self.reference = self.item()
        self.session = _session()
        self.claim(self.reference, self.session)
        self.hook(self.session, "session-start", ago(hours=1), source="startup")
        self.hook(self.session, "user-prompt-submit", ago(minutes=10))

    def notice(self, notification_type: str, when: str) -> None:
        self.hook(self.session, "notification", when, notification_type=notification_type)

    def tool_call(self, hook: str = "post-tool-use", agent: str | None = None) -> None:
        """`valkama hook claude <hook>` for one Bash call, at the clock's moment."""

        self.conn.commit()  # the hook reads and writes through connections of its own
        payload: dict[str, object] = {
            "session_id": self.session,
            "hook_event_name": {"post-tool-use": "PostToolUse"}.get(hook, "PostToolUseFailure"),
            "tool_name": "Bash",
        }
        if agent is not None:
            payload["agent_id"] = agent
        moment = int(NOW.timestamp()) * 1_000_000_000
        with mock.patch("time.time_ns", return_value=moment):
            entry.main(["claude", hook], io.BytesIO(json.dumps(payload).encode()), io.BytesIO())

    def prompted(self, *rows: tuple[str, dict], **fields: str) -> dict | None:
        """The state after a permission notice of a session whose transcript holds `rows`."""

        transcript = os.path.join(self.enterContext(tempfile.TemporaryDirectory()), "s.jsonl")
        with open(transcript, "w", encoding="utf-8") as handle:
            for kind, message in rows:
                print(json.dumps({"type": kind, "message": message}), file=handle)
        self.conn.commit()
        payload = {
            "session_id": self.session,
            "transcript_path": transcript,
            "hook_event_name": "Notification",
            "message": "Claude needs your permission",
            "notification_type": "permission_prompt",
            **fields,
        }
        moment = int(NOW.timestamp()) * 1_000_000_000
        with mock.patch("time.time_ns", return_value=moment):
            entry.main(
                ["claude", "notification"], io.BytesIO(json.dumps(payload).encode()), io.BytesIO()
            )
        return self.state()

    def test_a_question_the_client_asks_is_no_permission(self) -> None:
        asked = _calls("m1", ("t1", "AskUserQuestion"))
        ran = _calls("m1", ("t2", "Bash"))
        for name, expected, rows in (
            ("a question alone", "question", [asked]),
            ("a question after an answered call beside it", "question", [ran, asked, _ran("t2")]),
            (
                "a question before a logged request that repeats an old call",
                "question",
                [asked, ("api-request-blob", _calls("m0", ("t0", "Bash"))[1])],
            ),
            ("a call that needs leave", "permission", [ran]),
            ("a call beside an open question", "permission", [asked, ran]),
            (
                "a call after an answered question",
                "permission",
                [asked, _ran("t1"), _calls("m2", ("t3", "Bash"))],
            ),
            (
                "a call after a question a closed client left open",
                "permission",
                [asked, _calls("m2", ("t3", "Bash"))],
            ),
            ("a plan to approve", "permission", [_calls("m1", ("t1", "ExitPlanMode"))]),
            ("nothing open", "permission", [asked, _ran("t1")]),
            ("no call at all", "permission", []),
        ):
            with self.subTest(name):
                self.hook(self.session, "user-prompt-submit", ago(seconds=5))
                self.assertEqual(ask_state(expected, second()), self.prompted(*rows))

    def test_a_notice_that_names_no_readable_transcript_stays_a_permission(self) -> None:
        for path in ("", "s.jsonl", os.path.join(tempfile.gettempdir(), "no-such-session.jsonl")):
            with self.subTest(path=path):
                state = self.prompted(transcript_path=path)
                self.assertEqual(ask_state("permission", second()), state)

    def resumes(self) -> int:
        query = "SELECT COUNT(*) FROM execution_events WHERE kind = 'resume'"
        return int(self.conn.execute(query).fetchone()[0])

    def state(self) -> dict | None:
        return self.state_of(self.reference)

    def test_a_tool_call_after_a_permission_prompt_runs_the_turn_again(self) -> None:
        self.notice("permission_prompt", ago(minutes=5))
        self.assertEqual(
            ask_state("permission", second(minutes=5)),
            self.state(),
            "no tool call yet: it waits for the person",
        )
        self.tool_call()
        self.assertEqual(WORKING, self.state(), "the call ran, so the person answered")
        self.assertEqual(1, self.resumes())

    def test_a_failed_tool_call_runs_it_again_too(self) -> None:
        self.notice("elicitation_dialog", ago(minutes=5))
        self.tool_call("post-tool-use-failure")
        self.assertEqual(WORKING, self.state())

    def test_each_wait_is_ended_once_and_a_new_one_asks_again(self) -> None:
        self.notice("permission_prompt", ago(minutes=5))
        self.tool_call()
        self.tool_call()
        self.assertEqual(1, self.resumes(), "the second call found nothing waiting")
        self.notice("permission_prompt", ago(seconds=30))
        self.assertEqual(ask_state("permission", second(seconds=30)), self.state())
        self.tool_call()
        self.assertEqual((WORKING, 2), (self.state(), self.resumes()))

    def test_a_tool_call_with_no_wait_before_it_writes_nothing(self) -> None:
        self.conn.commit()
        count = "SELECT COUNT(*) FROM execution_events"
        before = self.conn.execute(count).fetchone()[0]
        self.tool_call()
        self.tool_call("post-tool-use-failure")
        self.assertEqual(before, self.conn.execute(count).fetchone()[0])
        self.assertEqual(WORKING, self.state())

    def test_a_subagents_tool_call_does_not_answer_its_parents_wait(self) -> None:
        self.notice("permission_prompt", ago(minutes=5))
        self.tool_call(agent="a1")
        self.assertEqual(
            (ask_state("permission", second(minutes=5)), 0),
            (self.state(), self.resumes()),
        )

    def test_a_sign_in_between_the_wait_and_the_call_changes_nothing(self) -> None:
        self.notice("permission_prompt", ago(minutes=5))
        self.notice("auth_success", ago(minutes=4))
        self.assertEqual(
            ask_state("permission", second(minutes=5)),
            self.state(),
            "a sign-in answers no permission",
        )
        self.tool_call()
        self.assertEqual(WORKING, self.state())

    def test_a_compaction_neither_answers_the_wait_nor_hides_it_from_the_call(self) -> None:
        self.notice("permission_prompt", ago(minutes=5))
        self.hook(self.session, "pre-compact", ago(minutes=4))
        self.hook(self.session, "session-start", ago(minutes=4), source="compact")
        self.assertEqual(ask_state("permission", second(minutes=5)), self.state())
        self.tool_call()
        self.assertEqual(WORKING, self.state())
        self.hook(self.session, "pre-compact", ago(seconds=20))
        self.hook(self.session, "session-start", ago(seconds=20), source="compact")
        self.assertEqual(WORKING, self.state(), "a turn across a compaction still runs")

    def test_an_idle_prompt_adds_nothing_to_the_turn_end_before_it(self) -> None:
        self.hook(self.session, "stop", ago(minutes=6))
        self.notice("idle_prompt", ago(minutes=5))
        self.assertEqual(WAITING, self.state())
        self.tool_call()
        self.assertEqual((WAITING, 0), (self.state(), self.resumes()), "nothing waits for it")

    def test_a_late_idle_prompt_does_not_end_a_newer_turn(self) -> None:
        self.hook(self.session, "stop", ago(minutes=8))
        self.hook(self.session, "user-prompt-submit", ago(minutes=2))
        self.notice("idle_prompt", ago(minutes=7))  # delivered from the spool after the prompt
        self.assertEqual(WORKING, self.state())

    def test_a_late_tool_call_after_the_turn_ended_reopens_nothing(self) -> None:
        self.notice("permission_prompt", ago(minutes=5))
        self.hook(self.session, "stop", ago(minutes=4))
        self.tool_call()
        self.assertEqual((WAITING, 0), (self.state(), self.resumes()))

    def test_a_session_end_after_a_wait_does_not_ask(self) -> None:
        self.notice("permission_prompt", ago(minutes=5))
        self.hook(self.session, "session-end", ago(minutes=4))
        self.assertIsNone(self.state())
        self.tool_call()
        self.assertEqual(0, self.resumes())


class LateEventTests(LiveWorkCase):
    """An event the spool delivers after rows that happened after it.

    The store stamps each row with the moment it arrived, so here the clock is the real
    one: what was recorded earlier arrived earlier, and a late event arrives after rows
    that happened after it. The last event is the one that happened last.
    """

    def setUp(self) -> None:
        super().setUp()
        self.now = datetime.now(UTC).replace(microsecond=0) + timedelta(seconds=1)
        clock = mock.patch.object(leases, "utc_now", return_value=self.now)
        clock.start()
        self.addCleanup(clock.stop)

    def at(self, **delta: float) -> str:
        return (self.now - timedelta(**delta)).strftime("%Y-%m-%dT%H:%M:%S.000Z")

    def test_a_late_prompt_leaves_the_notice_after_it_the_last_event(self) -> None:
        reference, session = self.item(), _session()
        self.claim(reference, session)
        self.hook(session, "user-prompt-submit", self.at(minutes=14))
        self.hook(
            session, "notification", self.at(minutes=10), notification_type="permission_prompt"
        )
        self.hook(session, "user-prompt-submit", self.at(minutes=12), delivery="spooled")
        self.assertEqual(
            ask_state("permission", self.at(minutes=10).replace(".000Z", "Z")),
            self.state_of(reference),
        )

    def test_a_late_prompt_keeps_the_write_made_after_it_in_its_turn(self) -> None:
        reference, session = self.item(), _session()
        self.hook(session, "session-start", self.at(minutes=20))
        self.hook(session, "user-prompt-submit", self.at(minutes=14))
        self.comment(reference, session)
        self.hook(session, "user-prompt-submit", self.at(minutes=12), delivery="spooled")
        self.assertEqual(WORKING, self.state_of(reference))

    def test_a_late_subagent_start_keeps_the_write_its_agent_made_after_it(self) -> None:
        reference, session = self.item(), _session()
        self.claim(reference, session)
        self.claim(self.item(), session)
        self.hook(session, "session-start", self.at(minutes=59), source="startup")
        self.hook(session, "user-prompt-submit", self.at(minutes=58))
        self.hook(session, "stop", self.at(minutes=4))
        self.comment(reference, session, "a1")
        self.hook(session, "subagent-start", self.at(minutes=3), agent="a1", delivery="spooled")
        self.assertEqual(WORKING, self.state_of(reference))


class StoreAgeTests(unittest.TestCase):
    """A store an earlier build wrote lacks what the map asks for, and reads empty."""

    def old_store(self, *, claim_column: bool, parent_column: bool) -> sqlite3.Connection:
        conn = sqlite3.connect(":memory:")
        conn.row_factory = sqlite3.Row
        self.addCleanup(conn.close)
        claim = ", claim_call_id INTEGER" if claim_column else ""
        parent = (
            ", parent_session_id TEXT NOT NULL DEFAULT '', agent_id TEXT, label TEXT"
            if parent_column
            else ""
        )
        conn.executescript(
            f"CREATE TABLE work_items(work_item_id TEXT, claim_ref TEXT{claim});"
            f"CREATE TABLE sessions(id TEXT, status TEXT, last_seen TEXT, started_at TEXT,"
            f" transcript_path TEXT{parent});"
            "CREATE TABLE execution_events(id INTEGER, kind TEXT, session_id TEXT, agent_id TEXT,"
            " identity_state TEXT, occurred_at TEXT, received_at TEXT, work_item_id TEXT,"
            " source TEXT);"
            "CREATE TABLE executions(work_item_id TEXT, status TEXT);"
            "CREATE TABLE usage_runs(session_id TEXT, agent_id TEXT, packet_item TEXT);"
            "INSERT INTO work_items(work_item_id, claim_ref) VALUES ('w', '');"
        )
        conn.execute("INSERT INTO executions VALUES ('w', 'running')")
        return conn

    def test_a_store_without_the_claim_call_or_the_parent_session_reads_empty(self) -> None:
        items = [{"work_item_id": "w", "checklist": []}]
        for claim_column, parent_column in ((False, False), (False, True), (True, False)):
            with self.subTest(claim=claim_column, parent=parent_column):
                conn = self.old_store(claim_column=claim_column, parent_column=parent_column)
                self.assertEqual(
                    {}, live_work.placed(conn, items, settings=participation.load(conn)).live
                )

    def test_the_same_store_with_both_columns_reads_its_attempt(self) -> None:
        conn = self.old_store(claim_column=True, parent_column=True)
        items = [{"work_item_id": "w", "checklist": []}]
        self.assertEqual(
            {"w": {"state": "working"}},
            live_work.placed(conn, items, settings=participation.load(conn)).live,
        )

    def test_a_store_without_attempts_reads_empty(self) -> None:
        conn = self.old_store(claim_column=True, parent_column=True)
        conn.execute("DROP TABLE executions")
        items = [{"work_item_id": "w", "checklist": []}]
        self.assertEqual({}, live_work.placed(conn, items, settings=participation.load(conn)).live)


class StreamTests(LiveWorkCase):
    def test_a_frame_is_written_when_the_map_changes_and_only_then(self) -> None:
        reference = self.item()
        session = _session()
        self.claim(reference, session)
        self.hook(session, "session-start", ago(minutes=30))
        frames = EventFrames(clock=lambda: 0.0)

        def frame() -> bytes | None:
            return frames.frame(json.dumps(views.planning_payload(self.conn, space=SPACE)))

        self.assertIsNotNone(frame())
        self.hook(session, "pre-compact", ago(minutes=20))
        self.assertIsNone(frame(), "an event that changes no state writes no frame")
        self.hook(session, "user-prompt-submit", ago(minutes=10))
        written = frame()
        self.assertIsNotNone(written)
        self.assertIn(b'"live_work": {"', written or b"")
        self.hook(session, "pre-compact", ago(minutes=5))
        self.assertIsNone(frame(), "a working session's heartbeat writes no frame")


class CostTests(LiveWorkCase):
    def test_a_space_of_1400_items_costs_seven_reads(self) -> None:
        bulk_items(self.conn, SPACE, 1400)
        claimed, stepped = self.item(), self.item(["step"])
        working, waiting = _session(), _session()
        self.claim(claimed, working)
        self.hook(working, "session-start", ago(minutes=30))
        self.hook(working, "subagent-start", ago(minutes=20), agent="a1")
        self.hook(working, "user-prompt-submit", ago(minutes=10))
        self.comment(claimed, working, "a1")
        self.hold_step(stepped, waiting)
        self.hook(waiting, "stop", ago(minutes=10))
        self.attempt(stepped, "running")
        inside: list[bool] = [False]
        statements: list[str] = []
        original = live_work.placed

        def measured(
            conn: sqlite3.Connection, items: object, *, settings: participation.Settings
        ) -> live_work.Placement:
            inside[0] = True
            try:
                return original(conn, items, settings=settings)  # type: ignore[arg-type]
            finally:
                inside[0] = False

        def trace(text: str) -> None:
            # SQLite traces what one statement runs inside it, such as the
            # table a `pragma_table_info` reads, as `-- ...`: part of that read.
            if inside[0] and not text.startswith("--"):
                statements.append(text)

        self.conn.set_trace_callback(trace)
        self.addCleanup(self.conn.set_trace_callback, None)
        with mock.patch.object(live_work, "placed", measured):
            found = views.planning_payload(self.conn, space=SPACE)["live_work"]

        self.assertEqual({self.identity(claimed): WORKING, self.identity(stepped): WORKING}, found)
        self.assertLessEqual(len(statements), 7, statements)
        self.assertTrue(any("'session_start'" in text for text in statements), statements)

    def test_what_is_held_costs_the_same_however_many_items_are_closed(self) -> None:
        claimed, stepped = self.item(), self.item(["step"])
        session = _session()
        self.claim(claimed, session)
        self.hold_step(stepped, session)
        self.hook(session, "session-start", ago(minutes=30))
        self.hook(session, "user-prompt-submit", ago(minutes=10))
        settings = participation.load(self.conn)
        listed = [
            {key: item[key] for key in ("work_item_id", "reference", "claim_ref", "checklist")}
            for item in service.list_work_items(self.conn, space=SPACE)
        ]

        def cost() -> int:
            batches = 0

            def count() -> int:
                nonlocal batches
                batches += 1
                return 0

            self.conn.set_progress_handler(count, 10)
            try:
                self.assertEqual(
                    {self.identity(claimed), self.identity(stepped)},
                    set(live_work.placed(self.conn, listed, settings=settings).live),
                )
                views.stale_claims(self.conn, settings=settings, space=SPACE)
            finally:
                self.conn.set_progress_handler(None, 0)
            return batches

        before = cost()
        added = bulk_items(self.conn, SPACE, 1400)
        self.conn.execute(
            "UPDATE work_items SET acceptance = 'assignment', state_id ="
            " (SELECT s.state_id FROM workflow_states s"
            "  WHERE s.workflow_id = work_items.workflow_id AND s.category = 'completed')"
            " WHERE work_item_id IN (SELECT value FROM json_each(?))",
            (json.dumps(sorted(added)),),
        )
        self.conn.commit()
        self.assertLess(cost(), before + 50, "no read here passes over the closed items")

    def test_the_lifecycle_read_walks_indexes_and_scans_no_table(self) -> None:
        """Event reads use the session index or key. A continuation uses two exact keys."""

        parameters = (json.dumps(["S"]), calls.KIND, calls.CONFIRMED, "compact")
        plan = self.conn.execute("EXPLAIN QUERY PLAN " + live_work._LIFECYCLE, parameters)
        reads = [str(row[-1]) for row in plan if str(row[-1]).startswith(("SEARCH", "SCAN"))]
        scans = [read for read in reads if read.startswith("SCAN")]
        self.assertEqual({"SCAN j VIRTUAL TABLE INDEX 1:", "SCAN newest", "SCAN l"}, set(scans))
        for read in reads:
            if read.startswith("SEARCH u "):
                self.assertRegex(
                    read,
                    r"USING INDEX sqlite_autoindex_usage_runs_\d+ \(session_id=\? AND agent_id=\?\)$",
                )
            elif read.startswith("SEARCH opened "):
                self.assertRegex(read, r"USING INDEX sqlite_autoindex_sessions_\d+ \(id=\?\)$")
            elif not read.startswith("SCAN"):
                self.assertRegex(
                    read, r"USING (INDEX execution_events_session|INTEGER PRIMARY KEY)"
                )


if __name__ == "__main__":
    unittest.main()
