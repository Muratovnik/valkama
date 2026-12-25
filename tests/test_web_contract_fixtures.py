"""The server's real answers, kept as fixtures the web's strict schemas read.

The browser suite runs against mocked routes, so it cannot see the server drift
from what the web accepts. This module builds a temporary store through the
real service, MCP and HTTP layers, reads it the way the web and an agent do,
and keeps those answers under `web/tests/fixtures/server/`.
`web/tests/serverFixtures.test.ts` validates each with the validators the
card and the question views use.

The test fails when the committed fixtures differ from what the server answers
now, so a change to an answer forces a fixture refresh, and the refresh is what
puts the change in front of the web's schemas:

    python -m tests.test_web_contract_fixtures --write

Every value that changes from run to run is normalized: each UUID becomes a
fixed one in the order it first appears, each timestamp one fixed instant in
the format it was written in, and the temporary directory a fixed path.
"""

from __future__ import annotations

import ast
import http.client
import json
import os
import re
import sqlite3
import sys
import tempfile
import threading
import time
import unittest
from datetime import UTC, datetime, timedelta
from functools import partial
from pathlib import Path
from unittest import mock
from urllib.parse import urlencode

from server import http_surface, mcp_surface, session_open, sessions, store, utc
from server.alerts import settings as alert_settings
from server.analytics import quota as analytics_quota
from server.hooks import ingest, marks, normalize, wake_state
from server.ops import doctor, git_hook, url_schemes
from server.planning import (
    calls,
    composed,
    leases,
    other_sessions,
    participation,
    read_model,
    requests,
    service,
    subscriptions,
    wait_circles,
)
from server.projects import project_registry
from server.quota import samples
from server.store_identity.metadata import read_store_metadata
from server.store_identity.refs import planning_space_entity
from tests.open_plan_fixtures import temporary_drive
from tests.registry_fixtures import project_entry, registry_bytes
from tests.test_planning_questions import BOOLEAN, CHOICE, MULTI, TEXT
from tests.web_fixture_answers import answer_writes
from tests.web_fixture_closed import closed_in_period
from tests.web_fixture_outside import outside_reads_of
from tests.web_fixture_reads import plain_reads
from tests.web_fixture_references import reference_reads
from tests.web_fixture_scripts import script_reads
from tests.web_fixture_work import work_reads

FIXTURES = Path(__file__).resolve().parents[1] / "web" / "tests" / "fixtures" / "server"
#: The directories this module reads whole, as tests/affected.py takes them.
READS_DIRECTORIES = ("web/tests/fixtures/server",)
PROJECT = "example-project"
SPACE = "MAIN"
_UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
_ISO = re.compile(r"^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d+)?(Z|[+-]\d{2}:\d{2})$")
_INSTANT = "2026-01-02T03:04:05"
# A day alone, as a chain's series names today.
_DAY = re.compile(r"^\d{4}-\d{2}-\d{2}$")


#: The session that claims a task and falls silent (`live_frame`).
QUIET_SESSION = "6f1c2a8e-0000-4000-8000-000000000004"


def _uri_path(root: Path) -> str:
    return root.as_uri().removeprefix("file:///")


#: A moment before the day the triage group is put off until (`triage_group`).
BEFORE_THE_GROUPS_DAY = datetime(2026, 11, 20, tzinfo=UTC)


class _Normalizer:
    """Rewrites what changes between runs into fixed values, the same across files."""

    def __init__(self, root: Path) -> None:
        self.root = root
        self.uuids: dict[str, str] = {}
        #: The fields whose moments the file being written keeps, as its scenario wrote them.
        self.kept: frozenset[str] = frozenset()

    def __call__(self, value: object) -> object:
        if isinstance(value, dict):
            # A key can be an id too: the read model's live work is keyed by its items' ids.
            return {
                self.text(key): found if key in self.kept else self(found)
                for key, found in value.items()
            }
        if isinstance(value, list):
            return [self(found) for found in value]
        if isinstance(value, str):
            return self.text(value)
        return value

    def text(self, value: str) -> str:
        found = _ISO.match(value)
        if found is not None:
            fraction = found.group(2) or ""
            return _INSTANT + ("." + "0" * (len(fraction) - 1) if fraction else "") + found.group(3)
        if _DAY.match(value):
            return _INSTANT[:10]
        # As a path and as a link encodes it; the plan names both.
        value = value.replace("://file/" + _uri_path(self.root), "://file//workspace")
        for spelling in (str(self.root), self.root.as_posix(), _uri_path(self.root)):
            value = value.replace(spelling, "/workspace")
        if value.startswith("/workspace"):
            value = value.replace("\\", "/")
        return _UUID.sub(self.uuid, value)

    def uuid(self, found: re.Match[str]) -> str:
        if found.group(0) not in self.uuids:
            self.uuids[found.group(0)] = f"00000000-0000-4000-8000-{len(self.uuids) + 1:012d}"
        return self.uuids[found.group(0)]


def _order_moves(workflow: dict) -> None:
    """Put a workflow's moves in its states' order: they stand in the order of the states' ids,
    which change run to run."""

    position = {state["state_id"]: state["position"] for state in workflow["states"]}
    workflow["transitions"].sort(key=lambda move: (position[move["from"]], position[move["to"]]))


class _Scenario:
    """One store with threads and questions in every state a card shows."""

    def __init__(self, root: Path) -> None:
        self.root = root
        #: The goal, the stage and the task done under the goal that `tree` files.
        self.tree_refs: dict[str, str] = {}
        #: The stage under the goal `goal_card` files.
        self.in_goal = ""
        conn = store.connect()
        try:
            service.create_planning_space(conn, name="Contract", key=SPACE)
            self.reference = str(
                service.create_work_item(conn, space=SPACE, title="Contract card")["reference"]
            )
            conn.commit()
            self.space_ref = {
                "data_scope_id": read_store_metadata(conn)["data_scope_id"],
                "space_key": SPACE,
            }
        finally:
            conn.close()
        entry = project_entry(PROJECT, root)
        entry["planning_binding"] = planning_space_entity(self.space_ref)
        (root / "projects.json").write_bytes(registry_bytes([entry]))
        self.server = http_surface.PlatformHTTPServer(
            ("127.0.0.1", 0), http_surface.Handler, token_path=root / "installation-token"
        )
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(2)

    def http(self, path: str, payload: dict | None = None) -> dict:
        """A call as the browser makes it, which binds the call to the interface."""

        client = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=60)
        try:
            client.request(
                "GET" if payload is None else "POST",
                path,
                body=None if payload is None else json.dumps(payload),
                headers={
                    "Content-Type": "application/json",
                    "Origin": f"http://127.0.0.1:{self.server.server_port}",
                    "Sec-Fetch-Site": "same-origin",
                    "X-Valkama-Session": self.server.security_context.browser_session_token,
                },
            )
            response = client.getresponse()
            answer = json.loads(response.read())
        finally:
            client.close()
        if response.status != 200:
            raise AssertionError(f"{path} answered {response.status}: {answer}")
        return answer

    def refusal(self, path: str, payload: dict | None = None) -> dict:
        """A call the server must refuse, as the browser makes it; a write when `payload`."""

        client = http.client.HTTPConnection("127.0.0.1", self.server.server_port, timeout=60)
        headers = {
            "Origin": f"http://127.0.0.1:{self.server.server_port}",
            "Sec-Fetch-Site": "same-origin",
        }
        if payload is not None:
            headers["Content-Type"] = "application/json"
            headers["X-Valkama-Session"] = self.server.security_context.browser_session_token
        try:
            client.request(
                "GET" if payload is None else "POST",
                path,
                body=None if payload is None else json.dumps(payload),
                headers=headers,
            )
            response = client.getresponse()
            answer = json.loads(response.read())
        finally:
            client.close()
        if response.status < 400:
            raise AssertionError(f"{path} answered {response.status}: {answer}")
        return answer

    def documents(self) -> dict[str, dict]:
        """The document routes, with what a path in a text can come to."""

        (self.root / "docs").mkdir()
        (self.root / "docs" / "plan.md").write_bytes(b"# Plan\n")
        (self.root / "docs" / "a.ts").write_bytes(b"a\n")
        space = planning_space_entity(self.space_ref)["resource_id"]
        paths = ["docs/plan.md", "docs/a.ts", "docs", "docs/gone.md", "../outside.md", "CON"]
        asked = urlencode([("space", space), *(("path", path) for path in paths)])
        document = urlencode({"project": PROJECT, "path": "docs/plan.md"})
        return {
            "documents-resolve": self.http(f"/api/documents/resolve?{asked}"),
            "documents-resolve-unbound": self.http("/api/documents/resolve?path=docs%2Fplan.md"),
            "documents-read": self.http(f"/api/documents/read?{document}"),
            "documents-search": self.http(
                f"/api/documents/search?{urlencode({'space': space, 'q': 'plan'})}"
            ),
            "documents-refused": self.refusal(
                f"/api/documents/read?{urlencode({'project': 'no-such-project', 'path': 'a.md'})}"
            ),
        }

    def tool(self, name: str, **arguments: object) -> dict:
        """A call as an agent makes it, through the MCP surface."""

        conn = store.connect()
        try:
            answer = mcp_surface.call_tool(conn, name, arguments)
            conn.commit()
        finally:
            conn.close()
        assert isinstance(answer, dict)
        return answer

    def scope(self, **others: str) -> str:
        return urlencode(
            {
                "scope_kind": "space",
                "data_scope_id": self.space_ref["data_scope_id"],
                "space_key": SPACE,
                **others,
            }
        )

    def subscriber(self, ref: str) -> None:
        """An agent of another session follows the card it holds nothing of."""

        conn = store.connect()
        try:
            follower = calls.Identity(
                state=calls.CONFIRMED,
                source=calls.CODEX_META,
                session_id="6f1c2a8e-0000-4000-8000-0000000000f5",
                agent_id="c6f4e0a3b2d1c519",
                client="codex",
            )
            with calls.bind(follower, "apply_work_item_changes"):
                subscriptions.subscribe(conn, read_model.item_row(conn, ref), True)
            conn.commit()
        finally:
            conn.close()

    def goal_card(self) -> dict:
        """A goal's card naming who works on it: its creator, and a holder under a stage.

        The stage under it is kept (`in_goal`), whose brief read names the goal as its parent.
        """

        def who(identity: str, agent: str | None = None) -> calls.Identity:
            return calls.Identity(
                state=calls.CONFIRMED,
                source=calls.CLAUDE_HOOK,
                session_id=identity,
                agent_id=agent,
                tool_use_id="t",
                client="claude-code",
            )

        creator = "6f1c2a8e-0000-4000-8000-0000000000e1"
        holder = "6f1c2a8e-0000-4000-8000-0000000000e2"
        conn = store.connect()
        try:
            with calls.bind(who(creator, "a7c3e9f1d2b4a608"), "create_work_item"):
                # Filed on the owner's word, so the work under it is accepted and taken.
                goal = str(
                    service.create_work_item(
                        conn,
                        space=SPACE,
                        title="Goal with participants",
                        kind="goal",
                        acceptance="assignment",
                    )["reference"]
                )
            stage = service.create_work_item(
                conn, space=SPACE, title="Its stage", kind="stage", parent=goal
            )["reference"]
            task = service.create_work_item(conn, space=SPACE, title="Its task", parent=stage)
            with calls.bind(who(holder), "claim_work_item"):
                service.claim_work_item(conn, str(task["reference"]))
            conn.commit()
        finally:
            conn.close()
        self.in_goal = str(stage)
        return self.http(f"/api/modules/planning/work-item?{self.scope(reference=goal)}")

    def session_gone(self) -> dict:
        """A request one session asked of another, read after the one asked ended."""

        def who(identity: str) -> calls.Identity:
            return calls.Identity(
                state=calls.CONFIRMED,
                source=calls.CLAUDE_HOOK,
                session_id=identity,
                tool_use_id="t",
                client="claude",
            )

        asker = "6f1c2a8e-0000-4000-8000-0000000000a1"
        asked = "6f1c2a8e-0000-4000-8000-0000000000a2"
        conn = store.connect()
        try:
            ref = str(
                service.create_work_item(conn, space=SPACE, title="Asked of a session")["reference"]
            )
            with calls.bind(who(asked), "claim_work_item"):
                service.claim_work_item(conn, ref)
            with calls.bind(who(asker), "create_work_item_request"):
                [request] = requests.ask_sessions(
                    conn, ref, sessions=[asked], prompt="May it be cancelled?", fields=[CHOICE]
                )
            conn.commit()
            sessions.op_ingest_session_event(
                conn, {"event": "session_end", "session_id": asked, "client": "claude"}
            )
            conn.commit()
        finally:
            conn.close()
        return self.http(f"/api/modules/planning/request?{self.scope(id=request['request_id'])}")

    def proposed_goal(self) -> dict:
        """The question about a goal an agent proposes, with the write that waits for the
        owner's answer."""

        agent = calls.Identity(
            state=calls.CONFIRMED,
            source=calls.CLAUDE_HOOK,
            session_id="6f1c2a8e-0000-4000-8000-0000000000b1",
            tool_use_id="t",
            client="claude",
        )
        conn = store.connect()
        try:
            with calls.bind(agent, "create_work_item"):
                answer = service.create_work_item(
                    conn, space=SPACE, title="Goal an agent proposes", kind="goal"
                )
            conn.commit()
        finally:
            conn.close()
        question = answer["waits_for_owner"]["question"]
        return self.http(f"/api/modules/planning/request?{self.scope(id=question)}")

    def option_actions(self) -> dict[str, dict]:
        """A question whose options carry Valkama writes, as the owner's answer left it: the
        line under each option, and the chosen one's results, one carried out and one that
        no longer applied; and the card it was asked on, whose history says each of them."""

        asked = str(
            self.tool(
                "create_work_item",
                space=SPACE,
                title="Export of the old route",
                checklist=["The route answers 410"],
            )["reference"]
        )
        other = str(
            self.tool("create_work_item", space=SPACE, title="Docs of the old route")["reference"]
        )
        card = self.http(f"/api/modules/planning/work-item?{self.scope(reference=asked)}")
        step = card["state"]["payload"]["work_item"]["checklist"][0]["id"]
        summary = {"done": "The route is gone.", "next": "Nothing."}
        question = self.tool(
            "create_work_item_request",
            id=asked,
            kind="decision",
            prompt="Drop the old route?",
            fields=[
                {
                    "id": "route",
                    "label": "Route",
                    "type": "choice",
                    "required": True,
                    "options": [
                        {
                            "id": "drop",
                            "label": "Drop it",
                            "recommended": True,
                            "actions": [
                                {
                                    "do": "close",
                                    "item": other,
                                    "state": "cancelled",
                                    "summary": summary,
                                },
                                {"do": "tick", "step": step},
                                {"do": "link", "other": other, "kind": "relates-to"},
                            ],
                        },
                        {
                            "id": "keep",
                            "label": "Keep it",
                            "actions": [
                                {
                                    "do": "transition",
                                    "state": "blocked",
                                    "reason": "Waits for the vendor.",
                                }
                            ],
                        },
                        {
                            "id": "later",
                            "label": "Later",
                            "actions": [
                                {
                                    "do": "defer",
                                    "until": "2099-01-01",
                                    "reason": "Waits for the owner to ask again.",
                                    "when": {"on": "signal", "signal": "vendor-replied"},
                                    "then": "ask",
                                }
                            ],
                        },
                    ],
                }
            ],
            author="asking-agent",
        )
        self.http(
            "/api/planning/work-item/checklist/tick",
            {"id": asked, "item_id": step, "author": "user"},
        )
        self.http(
            "/api/planning/request/answer",
            {
                "id": question["request_id"],
                "expected_revision": question["revision"],
                "author": "user",
                "answers": {"route": "drop"},
            },
        )
        return {
            "request-option-actions": self.http(
                f"/api/modules/planning/request?{self.scope(id=question['request_id'])}"
            ),
            "card-option-actions": self.http(
                f"/api/modules/planning/work-item?{self.scope(reference=asked)}"
            ),
        }

    def triage_group(self) -> dict:
        """The question about a group of findings an agent proposes as one goal, with the
        write that waits for the owner's answer."""

        findings = [
            str(self.tool("create_work_item", space=SPACE, title=title)["reference"])
            for title in ("Finding in the export", "Another finding in the export")
        ]
        # The day the group is put off until stays in the committed fixture, so the clock
        # stands before it: on a real clock that day comes and the put-off is refused.
        with mock.patch.object(leases, "utc_now", lambda: BEFORE_THE_GROUPS_DAY):
            answer = self.tool(
                "create_work_item",
                space=SPACE,
                title="Group of export findings",
                kind="goal",
                checklist=["The export writes every field"],
                group={
                    "items": findings,
                    "answer": "later",
                    "until": "2026-12-01",
                    "why": "One fix",
                },
            )
        question = answer["waits_for_owner"]["question"]
        return self.http(f"/api/modules/planning/request?{self.scope(id=question)}")

    def participation(self) -> dict[str, dict]:
        """The owner's participation as Settings reads and writes it: a space with one value
        of its own and a label's rule over a shared one, a write's answer, and the space's
        record its launch place write answers with."""

        self.http(
            "/api/planning/participation", {"space": None, "key": "goal_close", "value": "human"}
        )
        self.http(
            "/api/planning/participation",
            {"space": None, "label": "flow", "ready": True, "description": "The main line"},
        )
        self.http(
            "/api/planning/participation",
            {"space": SPACE, "label": "flow", "ready": False, "description": None},
        )
        written = self.http(
            "/api/planning/participation", {"space": SPACE, "key": "lease_quiet_days", "value": 5}
        )
        record = self.http(
            "/api/planning/space/settings",
            {"space": SPACE, "launch_place": "item_project", "author": "user"},
        )
        _order_moves(record["workflow"])
        return {
            "participation-space": self.http(f"/api/planning/participation?space={SPACE}"),
            "participation-shared": self.http("/api/planning/participation"),
            "participation-written": written,
            "space-settings": record,
        }

    def put_off(self) -> dict[str, dict]:
        """A card put off until another item, and one that came back when the item it
        waited on was deleted."""

        made = [
            str(self.tool("create_work_item", space=SPACE, title=title)["reference"])
            for title in ("Put off card", "Awaited card", "Came back card", "Dropped card")
        ]
        waiting, awaited, back, dropped = made
        for ref, until in ((waiting, awaited), (back, dropped)):
            self.http(
                "/api/planning/work-item/apply",
                {"id": ref, "defer": {"until": until, "reason": "Waits for the other card."}},
            )
        self.http("/api/planning/work-item/delete", {"id": dropped})
        return {
            "card-deferred": self.http(
                f"/api/modules/planning/work-item?{self.scope(reference=waiting)}"
            ),
            "card-returned": self.http(
                f"/api/modules/planning/work-item?{self.scope(reference=back)}"
            ),
        }

    def watched(self) -> dict[str, dict]:
        """A card with a watch waiting on it, one that fired on a signal with its note, and
        one its setter cancelled."""

        ref = str(self.tool("create_work_item", space=SPACE, title="Watched card")["reference"])
        setter = calls.Identity(
            state=calls.CONFIRMED,
            source=calls.CLAUDE_HOOK,
            session_id="6f1c2a8e-0000-4000-8000-0000000000f6",
            client="claude",
        )
        conn = store.connect()
        # The hook that wakes the session has left what it leaves at the start of a turn.
        state = marks.directory(str(store.db_path()))
        Path(state).mkdir(exist_ok=True)
        wake_state.write(
            state, str(setter.session_id), time.time(), wake_state.DAY, wake_state.LEFT
        )
        try:
            with calls.bind(setter, "apply_work_item_changes"):
                service.set_watch(conn, ref, {"on": "signal", "signal": "built"})
                service.set_watch(
                    conn, ref, {"on": "silence", "quiet_days": 2, "action": "to_triage"}
                )
                gone = service.set_watch(conn, ref, {"on": "signal", "signal": "gone"})
                service.cancel_watch(conn, ref, gone["watch_id"])
            with calls.bind(calls.Identity(state=calls.UNCONFIRMED, source=calls.CLI), "signal"):
                service.send_signal(conn, ref, "built", "artifacts in out/")
            conn.commit()
        finally:
            conn.close()
        return {
            "card-watched": self.http(
                f"/api/modules/planning/work-item?{self.scope(reference=ref)}"
            ),
        }

    def unblocked(self) -> dict[str, dict]:
        """A blocked card its watch put back in the queue, its setter gone before it fired."""

        back = str(self.tool("create_work_item", space=SPACE, title="Unblocked card")["reference"])
        setter = calls.Identity(
            state=calls.CONFIRMED,
            source=calls.CLAUDE_HOOK,
            session_id="6f1c2a8e-0000-4000-8000-0000000000f6",
            client="claude",
        )
        conn = store.connect()
        try:
            with calls.bind(setter, "apply_work_item_changes"):
                service.set_watch(conn, back, {"on": "signal", "signal": "key-came"})
                service.transition_work_item(
                    conn,
                    back,
                    "blocked",
                    reason="The `licence` key is late.",
                    acceptance="assignment",
                )
            with calls.bind(calls.Identity(state=calls.UNCONFIRMED, source=calls.CLI), "signal"):
                service.send_signal(conn, back, "key-came")
            service.return_unseen(conn)
            conn.commit()
        finally:
            conn.close()
        return {
            "card-came-back": self.http(
                f"/api/modules/planning/work-item?{self.scope(reference=back)}"
            )
        }

    def left_waiting(self) -> dict[str, dict]:
        """A ready card its holder left waiting for a signal, which the queue keeps, and a blocked
        one the owner's answer put back in the queue, its asker gone before it came."""

        left, answered = (
            str(self.tool("create_work_item", space=SPACE, title=title)["reference"])
            for title in ("Left waiting card", "Answered card")
        )
        holder = calls.Identity(
            state=calls.CONFIRMED,
            source=calls.CLAUDE_HOOK,
            session_id="6f1c2a8e-0000-4000-8000-0000000000f7",
            client="claude",
        )
        conn = store.connect()
        try:
            for ref in (left, answered):
                service.transition_work_item(conn, ref, "ready", acceptance="assignment")
            with calls.bind(holder, "apply_work_item_changes"):
                service.claim_work_item(conn, left)
                service.set_watch(conn, left, {"on": "signal", "signal": "key-came"})
                service.claim_work_item(conn, left, release=True)
                service.claim_work_item(conn, answered)
                asked = requests.create(
                    conn, answered, kind="question", prompt="Which licence?", fields=[TEXT]
                )
                service.transition_work_item(conn, answered, "blocked", reason="No licence.")
                service.claim_work_item(conn, answered, release=True)
            with calls.bind(calls.browser(), "answer"):
                requests.resolve(
                    conn,
                    asked["request_id"],
                    status="answered",
                    expected_revision=asked["revision"],
                    answers={TEXT["id"]: "MIT"},
                )
            service.return_unseen(conn)
            conn.commit()
        finally:
            conn.close()
        return {
            name: self.http(f"/api/modules/planning/work-item?{self.scope(reference=ref)}")
            for name, ref in (("card-left-waiting", left), ("card-answered", answered))
        }

    def others_finished(self) -> dict[str, dict]:
        """A card whose watch on the other sessions fired: two finished, one waits for the owner
        in the middle of its turn and one for others with its turn over.
        What the sessions do is given, since it is read of the machine the test runs on."""

        ref = str(self.tool("create_work_item", space=SPACE, title="Last card")["reference"])
        setter = calls.Identity(
            state=calls.CONFIRMED,
            source=calls.CLAUDE_HOOK,
            session_id="6f1c2a8e-0000-4000-8000-0000000000f8",
            client="claude",
        )
        one, two, asks, expects = (
            other_sessions.Session(f"6f1c2a8e-0000-4000-8000-0000000000e{number}", "claude")
            for number in range(4)
        )
        waits = (
            composed.wait(
                "condition",
                f"when {ref} comes to review",
                condition=composed.watch(
                    "state", f"when {ref} comes to review", reference=ref, state="review"
                ).message(),
            ),
            composed.wait("owner", f"the owner's answer on {ref}", reference=ref),
        )
        others = [
            other_sessions.Others(other_sessions.AT_WORK),
            other_sessions.Others(
                other_sessions.FINISHED,
                (one, two),
                (asks,),
                (other_sessions.Expecting(expects, waits),),
            ),
        ]
        conn = store.connect()
        try:
            with mock.patch.object(other_sessions, "read", side_effect=others):
                with calls.bind(setter, "apply_work_item_changes"):
                    service.set_watch(conn, ref, {"on": "sessions"})
                with calls.bind(calls.valkama(), "watches"), service.marking(conn):
                    service.sweep_watches(conn, limit=1)
            conn.commit()
        finally:
            conn.close()
        return {
            "card-others-finished": self.http(
                f"/api/modules/planning/work-item?{self.scope(reference=ref)}"
            ),
        }

    def circled(self) -> dict[str, dict]:
        """A card brought back because it and the item it was put off until, which it blocks,
        waited for each other, as a build that refused no circle let them."""

        first, second = (
            str(self.tool("create_work_item", space=SPACE, title=title)["reference"])
            for title in ("Circled card", "Its other card")
        )
        conn = store.connect()
        try:
            with mock.patch.object(wait_circles, "refuse"):
                service.link_work_items(conn, first, second, "blocks")
                service.defer_work_item(conn, first, until=second, reason="After it")
            with service.marking(conn):
                service.break_circles(conn, limit=1)
            conn.commit()
        finally:
            conn.close()
        return {
            "card-circled": self.http(
                f"/api/modules/planning/work-item?{self.scope(reference=first)}"
            )
        }

    def carried_over(self) -> dict[str, dict]:
        """A card with watches this build sets none of: one that waits for a script and two that
        ended on one, as an earlier build left them, and one of a kind another build knows."""

        ref = str(self.tool("create_work_item", space=SPACE, title="Carried card")["reference"])
        setter = calls.Identity(
            state=calls.CONFIRMED,
            source=calls.CLAUDE_HOOK,
            session_id="6f1c2a8e-0000-4000-8000-0000000000f7",
            client="claude",
        )
        broke = "the script broke 3 times in a row: it exited 3"
        script = {
            "argv": ["C:\\tools\\one.exe", "--check"],
            "cwd": "C:\\fixture",
            "every_minutes": 15,
            "timeout_seconds": 60,
        }
        conn = store.connect()
        try:
            with calls.bind(setter, "apply_work_item_changes"):
                ids = [
                    str(service.set_watch(conn, ref, {"on": "signal", "signal": name})["watch_id"])
                    for name in ("one", "two", "three", "four")
                ]
            for watch_id, condition, params, ended in (
                (ids[0], "script", script, None),
                (
                    ids[1],
                    "script",
                    script,
                    (broke, "script_broken", '{"failure":"exit","code":3,"errors":3}'),
                ),
                (ids[2], "script", script, ("the owner refused the script", None, None)),
                (ids[3], "tide", {"port": "one"}, None),
            ):
                conn.execute(
                    "UPDATE work_item_watches SET condition = ?, params = ? WHERE watch_id = ?",
                    (condition, json.dumps(params), watch_id),
                )
                if ended is not None:
                    conn.execute(
                        "UPDATE work_item_watches SET state = 'expired', ended_at = since,"
                        " outcome = ?, outcome_key = ?, outcome_values = ?, note = 'no host'"
                        " WHERE watch_id = ?",
                        (*ended, watch_id),
                    )
            conn.commit()
        finally:
            conn.close()
        return {
            "card-watches-carried": self.http(
                f"/api/modules/planning/work-item?{self.scope(reference=ref)}"
            ),
        }

    def counted(self) -> dict[str, dict]:
        """A card put off until a day or two new comments, with one written, and one that
        came back with the one new comment it waited for."""

        counting, answered = (
            str(self.tool("create_work_item", space=SPACE, title=title)["reference"])
            for title in ("Counting card", "Answered card")
        )
        for ref, until in ((counting, "2099-01-01 or 2 comments"), (answered, "1 comment")):
            self.http(
                "/api/planning/work-item/apply",
                {"id": ref, "defer": {"until": until, "reason": "Waits for news."}},
            )
            self.http("/api/planning/work-item/apply", {"id": ref, "comment": {"body": "News."}})
        return {
            "card-deferred-comments": self.http(
                f"/api/modules/planning/work-item?{self.scope(reference=counting)}"
            ),
            "card-returned-comments": self.http(
                f"/api/modules/planning/work-item?{self.scope(reference=answered)}"
            ),
        }

    def came_back(self) -> dict[str, dict]:
        """The question about a task under an accepted goal, put off until a day that has come."""

        goal = self.tool(
            "create_work_item",
            space=SPACE,
            title="Goal with a task put off",
            kind="goal",
            acceptance="assignment",
        )["reference"]
        ref = str(
            self.tool("create_work_item", space=SPACE, title="Put off card", parent=goal)[
                "reference"
            ]
        )
        self.tool(
            "apply_work_item_changes",
            id=ref,
            defer={"until": "2098-01-01", "reason": "Waits for the day.", "then": "ask"},
        )
        conn = store.connect()
        try:
            with mock.patch.object(leases, "utc_now", lambda: datetime(2098, 1, 2, tzinfo=UTC)):
                service.return_due(conn)
            conn.commit()
            (question,) = conn.execute(
                "SELECT request_id FROM work_item_requests WHERE prompt_key = 'put_off_came'"
                " ORDER BY rowid DESC LIMIT 1"
            ).fetchone()
        finally:
            conn.close()
        return {
            "request-put-off-came": self.http(
                f"/api/modules/planning/request?{self.scope(id=question)}"
            )
        }

    def put_off_asked(self) -> dict[str, dict]:
        """The question about an accepted goal an agent puts off, where that is the owner's
        to decide."""

        goal = str(
            self.tool(
                "create_work_item",
                space=SPACE,
                title="Goal an agent puts off",
                kind="goal",
                acceptance="assignment",
            )["reference"]
        )
        self.http(
            "/api/planning/participation", {"space": SPACE, "key": "goal_defer", "value": "human"}
        )
        answer = self.tool(
            "apply_work_item_changes",
            id=goal,
            defer={"until": "2099-01-01", "reason": "Waits for word.", "then": "ask"},
        )
        question = answer["waits_for_owner"]["question"]
        return {
            "request-put-off-asked": self.http(
                f"/api/modules/planning/request?{self.scope(id=question)}"
            )
        }

    def on_word(self) -> dict[str, dict]:
        """A goal that waits for the owner's word to start, a task under it, the question
        that is the wait, and the question whether to accept what was done in the task."""

        goal = str(
            self.tool(
                "create_work_item",
                space=SPACE,
                title="Goal to start on the word",
                kind="goal",
                acceptance="assignment",
            )["reference"]
        )
        task = str(
            self.tool("create_work_item", space=SPACE, title="Task under it", parent=goal)[
                "reference"
            ]
        )
        held = self.tool(
            "apply_work_item_changes",
            id=goal,
            start={"when": "word", "words": "Take it on, but do not start yet."},
        )
        asked = held["applied"]["start"]["request_id"]
        listed = self.http(f"/api/modules/planning/requests?{self.scope(status='pending')}")
        under = self.http(f"/api/modules/planning/work-item?{self.scope(reference=task)}")
        self.tool(
            "apply_work_item_changes",
            id=task,
            summary={"done": "Written before", "next": "Nothing"},
            transition={"state": "review", "to_check": "Whether it reads well"},
        )
        [about] = self.tool("list_work_item_requests", id=task)["requests"]
        return {
            "card-on-word": self.http(
                f"/api/modules/planning/work-item?{self.scope(reference=goal)}"
            ),
            "card-under-on-word": under,
            "requests-on-word": listed,
            "request-on-word": self.http(f"/api/modules/planning/request?{self.scope(id=asked)}"),
            "request-under-on-word": self.http(
                f"/api/modules/planning/request?{self.scope(id=about['id'])}"
            ),
        }

    def converted(self) -> dict[str, dict]:
        """A bug at work converted into a goal, read as the card reads the goal it became.

        The goal keeps the bug's steps and its kind as a label, and the work under way
        goes on in the task it left under it.
        """

        bug = str(
            self.tool(
                "create_work_item", space=SPACE, title="Converted card", kind="bug", claim=True
            )["reference"]
        )
        self.tool(
            "apply_work_item_changes", id=bug, checklist=[{"text": "Found", "done": True}, "Fix"]
        )
        self.tool("apply_work_item_changes", id=bug, convert={"to": "goal"})
        self._at_one_moment(bug)
        return {
            "card-converted": self.http(
                f"/api/modules/planning/work-item?{self.scope(reference=bug)}"
            )
        }

    @staticmethod
    def _at_one_moment(goal: str) -> None:
        """Give the history of a goal and of the work under it one moment. The store stamps
        whole seconds, and which of them moved last is told by the number only within one: a
        conversion that a second divides would answer another way."""

        conn = store.connect()
        try:
            moved = read_model.item_row(conn, goal)["work_item_id"]
            conn.execute(
                "WITH family AS (SELECT work_item_id FROM work_items"
                "  WHERE work_item_id = ?1 OR parent_id = ?1)"
                " UPDATE work_item_events SET created_at = (SELECT MAX(created_at)"
                "  FROM work_item_events WHERE work_item_id IN family) WHERE work_item_id IN family",
                (moved,),
            )
            conn.commit()
        finally:
            conn.close()

    def executor_card(self) -> dict:
        """A card whose claim, steps and agents each name an executor."""

        session = "6f1c2a8e-0000-4000-8000-000000000001"
        finished = "6f1c2a8e-0000-4000-8000-000000000002"

        def who(identity: str, agent: str | None = None) -> calls.Identity:
            return calls.Identity(
                state=calls.CONFIRMED,
                source=calls.CLAUDE_HOOK,
                session_id=identity,
                agent_id=agent,
                tool_use_id="t",
                client="claude",
            )

        conn = store.connect()
        try:
            ref = str(
                service.create_work_item(conn, space=SPACE, title="Card with executors")[
                    "reference"
                ]
            )
            service.set_checklist(conn, ref, ["An agent's", "A person's", "A digest's"])
            agent, person, digest = service.get_work_item(conn, ref)["checklist"]
            with calls.bind(who(session), "claim_work_item"):
                service.claim_work_item(conn, ref)
            with calls.bind(who(session, "a4d2c8f1e0b3a297"), "claim_work_item_checklist_item"):
                service.claim_checklist_item(conn, ref, agent["id"])
            service.claim_checklist_item(conn, ref, person["id"], author="the owner")
            with calls.bind(who("session-" + "x" * 50), "claim_work_item_checklist_item"):
                service.claim_checklist_item(conn, ref, digest["id"])
            with calls.bind(who(finished, "b5e3d9a2f1c4b308"), "comment_work_item"):
                service.comment_work_item(conn, ref, "From an agent of a finished session.")
            for identity, opened_in, opened_host in (
                (session, "ide", "vscode"),
                (finished, "app", "claude-desktop"),
            ):
                sessions.record_place(
                    conn,
                    identity,
                    opened_in=opened_in,
                    opened_host=opened_host,
                    opened_folder="",
                    host_session_id="",
                    current=True,
                )
            conn.execute("UPDATE sessions SET status = 'ended' WHERE id = ?", (finished,))
            conn.commit()
        finally:
            conn.close()
        # A person's comment here that tells the contract card, which then reads its record.
        self.http(
            "/api/planning/work-item/comment",
            {
                "id": ref,
                "body": "Decided to keep the old route; the contract card can drop it.",
                "author": "user",
                "mentions": [self.reference],
            },
        )
        return self.http(f"/api/modules/planning/work-item?{self.scope(reference=ref)}")

    def usage(self) -> dict[str, dict]:
        """The usage reads of the card: a priced row, a row of a model with no price, no item.
        The priced row's context is two tools' results and the model's output; the row with no
        price has no parts, as one read before they were kept."""

        session = "sess-usage"
        conn = store.connect()
        try:
            item = str(read_model.item_row(conn, self.reference)["work_item_id"])
            runs = {}
            segments: list[int | None] = []
            for agent in ("", "worker"):
                runs[agent] = conn.execute(
                    "INSERT INTO usage_runs(session_id, agent_id, client, path, first_at, last_at,"
                    " read_at) VALUES (?, ?, 'claude', 'transcript.jsonl', ?, ?, ?)",
                    (
                        session,
                        agent,
                        *("2026-11-10T10:00:00.000Z",) * 2,
                        "2026-11-10T11:00:00.000Z",
                    ),
                ).lastrowid
            for agent, model, work_item, signal, start, cost, tokens in (
                (
                    "",
                    "claude-opus-5-5",
                    item,
                    "next_write",
                    "10:00",
                    0.25,
                    (1000, 20000, 300, None, 400, None),
                ),
                (
                    "worker",
                    "claude-unknown-9",
                    item,
                    "held_step",
                    "10:05",
                    None,
                    (50, None, None, None, 7, 2),
                ),
                ("", "claude-opus-5-5", None, None, "10:20", 0.01, (10, None, None, None, 1, None)),
            ):
                segments.append(
                    conn.execute(
                        "INSERT INTO usage_segments(run_id, session_id, agent_id, model, started_at,"
                        " ended_at, seconds, work_item_id, signal, input_tokens, cached_read_tokens,"
                        " cache_write_5m_tokens, cache_write_1h_tokens, output_tokens,"
                        " reasoning_tokens, estimated_api_cost_usd, price_book, quality)"
                        " VALUES (?, ?, ?, ?, ?, ?, 600, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'observed')",
                        (
                            runs[agent],
                            session,
                            agent,
                            model,
                            f"2026-11-10T{start}:00.000Z",
                            f"2026-11-10T{start[:3]}{int(start[3:]) + 10:02d}:00.000Z",
                            work_item,
                            signal,
                            *tokens,
                            cost,
                            None if cost is None else "2026-11-10",
                        ),
                    ).lastrowid
                )
            conn.executemany(
                "INSERT INTO usage_context_parts(segment_id, class, subject, part, calls,"
                " appended_tokens, input_tokens, cached_read_tokens, cache_write_5m_tokens,"
                " output_tokens, estimated_api_cost_usd, estimated_tokens)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                [
                    (segments[0], "tool", "Bash", "result", 3, 500, 600, 12000, 200, 0, 0.12, 0),
                    (segments[0], "tool", "Read", "result", 1, 300, 400, 8000, 100, 0, 0.08, 400),
                    (segments[0], "output", "response", "response", 0, 0, 0, 0, 0, 400, 0.05, 0),
                ],
            )
            self.seats(conn, item)
            conn.commit()
        finally:
            conn.close()
        return {
            "usage-item": self.http(
                f"/api/planning/work-item/usage?{urlencode({'id': self.reference, 'scope': 'item'})}"
            ),
            "usage-session": self.http(
                f"/api/planning/session/usage?{urlencode({'session_id': session})}"
            ),
            # The Analytics read of the same rows: two of the caller's days, by item and
            # model, beside the two days before.
            "analytics-usage": self.http(
                "/api/analytics/usage?"
                + urlencode(
                    {
                        "from": "2026-11-09",
                        "to": "2026-11-11",
                        "utc_offset": "180",
                        "group_by": "work_item,model",
                        "compare": "true",
                    }
                )
            ),
            # The same days filtered to the item, which the answer then names, and what its
            # context held, the two shapes the page reads one filter in.
            **{
                name: self.http(
                    "/api/analytics/usage?"
                    + urlencode(
                        {
                            "from": "2026-11-09",
                            "to": "2026-11-11",
                            "utc_offset": "180",
                            "work_item": item,
                            **grouped,
                        }
                    )
                )
                for name, grouped in (
                    ("analytics-usage-item", {"group_by": "work_item"}),
                    ("analytics-context-item", {"group_by": "context_source", "listing": "true"}),
                )
            },
            # The day after, by the seat: an account, one known by its weekly reset, an
            # organization's work no sample places, unknown.
            "analytics-usage-seat": self.http(
                "/api/analytics/usage?"
                + urlencode(
                    {
                        "from": "2026-11-12",
                        "to": "2026-11-13",
                        "utc_offset": "180",
                        "group_by": "seat",
                    }
                )
            ),
            # That day narrowed to the account, by model, beside the day before, when the
            # session's work for its organization was on no account yet: `unplaced`.
            "analytics-usage-account": self.http(
                "/api/analytics/usage?"
                + urlencode(
                    {
                        "from": "2026-11-12",
                        "to": "2026-11-13",
                        "utc_offset": "180",
                        "group_by": "model",
                        "seat": "org-fixture/acct-fixture",
                        "compare": "true",
                    }
                )
            ),
        }

    @staticmethod
    def seats(conn: sqlite3.Connection, item: str) -> None:
        """A session's work on 2026-11-12, after the days the reads above cover: on the seat
        an account's poll names, then on one no account names, then for no organization,
        then for an organization no sample reads. The day before, another session's work for
        the same organization, ahead of every sample, is on no account of it. Their runs'
        last record is the card's, so the reads above say the same. Its stretch on the
        account's seat is the card's, so the card's read has a week of quota; the stretch
        before the day has no reading before it and takes the seat of the session's next, so
        the card's is half that seat's cost."""

        session, organization = "sess-seat", "org-fixture"

        def run_of(session: str) -> int | None:
            return conn.execute(
                "INSERT INTO usage_runs(session_id, agent_id, client, path, first_at, last_at,"
                " read_at) VALUES (?, '', 'claude', ?, ?, ?, ?)",
                (
                    session,
                    f"{session}.jsonl",
                    *("2026-11-10T10:00:00.000Z",) * 2,
                    "2026-11-10T11:00:00.000Z",
                ),
            ).lastrowid

        run, loose = run_of(session), run_of("sess-loose")
        conn.execute(
            "INSERT INTO usage_segments(run_id, session_id, agent_id, model, started_at,"
            " ended_at, seconds, input_tokens, output_tokens, estimated_api_cost_usd,"
            " price_book, quality, organization)"
            " VALUES (?, 'sess-loose', '', 'claude-opus-5-5', '2026-11-11T12:00:00.000Z',"
            " '2026-11-11T12:20:00.000Z', 1200, 20, 2, 0.02, '2026-11-10', 'observed', ?)",
            (loose, organization),
        )
        for start, end, held, work_item in (
            # What the session worked for, before the day read.
            ("2026-11-11T20:00:00.000Z", "2026-11-11T20:00:00.000Z", organization, None),
            ("2026-11-12T09:00:00.000Z", "2026-11-12T09:10:00.000Z", organization, item),
            ("2026-11-12T09:20:00.000Z", "2026-11-12T09:30:00.000Z", organization, None),
            ("2026-11-12T09:40:00.000Z", "2026-11-12T09:50:00.000Z", None, None),
            ("2026-11-12T10:00:00.000Z", "2026-11-12T10:10:00.000Z", "org-unread", None),
        ):
            conn.execute(
                "INSERT INTO usage_segments(run_id, session_id, agent_id, model, started_at,"
                " ended_at, seconds, work_item_id, input_tokens, output_tokens,"
                " estimated_api_cost_usd, price_book, quality, organization)"
                " VALUES (?, ?, '', 'claude-opus-5-5', ?, ?, 600, ?, 10, 1, 0.01, '2026-11-10',"
                " 'observed', ?)",
                (run, session, start, end, work_item, held),
            )
        for at, source, owner, account, seat in (
            ("2026-11-12T08:00:00.000Z", "poll", organization, "acct-fixture", "week:2026-11-16T09:00Z"),
            ("2026-11-12T08:30:00.000Z", "mod", None, None, "week:2026-11-16T09:00Z"),
            ("2026-11-12T09:15:00.000Z", "mod", None, None, "week:2026-11-17T19:00Z"),
        ):  # fmt: skip
            conn.execute(
                "INSERT INTO quota_samples(at, source, organization, session_id, account_uuid,"
                " seat, kind, percent) VALUES (?, ?, ?, ?, ?, ?, 'week', 40)",
                (at, source, owner, None if owner else session, account, seat),
            )

    def quota(self) -> dict[str, dict]:
        """The quota read as of a fixed moment: every kind of window, no source, a seat; and
        the past read of the five hours before the account's current ones.

        One account read by the poll: its five hours twice and fresh, after a window of five
        hours that reset four hours before, its week and a model's week silent, and its usage
        credits. An organization that worked with no source, and a session's account known
        by its seat alone. The reads are held at `moment`, which every reading is placed
        before, so its paces stay the same.
        """

        moment = datetime(2026, 11, 10, 10, 0, tzinfo=UTC)

        def ago(**span: float) -> str:
            return (moment - timedelta(**span)).isoformat()

        five_reset = (moment + timedelta(hours=2)).isoformat()
        week_reset = (moment + timedelta(days=3)).isoformat()
        week_seat = samples.seat_for_week(week_reset)
        seat_reset = (moment + timedelta(days=5)).isoformat()
        organization = "6f1c2a8e-0000-4000-8000-0000000000a1"
        account = "0b7d4e19-0000-4000-8000-0000000000a2"
        conn = store.connect()
        try:
            run = conn.execute(
                "INSERT INTO usage_runs(session_id, agent_id, client, path, first_at, last_at,"
                " read_at) VALUES ('sess-quota', '', 'claude', 'quota.jsonl', ?, ?, ?)",
                (ago(hours=3), ago(hours=1), ago(hours=1)),
            ).lastrowid
            for session, worked_for in (
                ("sess-quota", "6f1c2a8e-0000-4000-8000-0000000000b1"),
                ("sess-seat", "6f1c2a8e-0000-4000-8000-0000000000c1"),
            ):
                conn.execute(
                    "INSERT INTO usage_segments(run_id, session_id, agent_id, model, started_at,"
                    " ended_at, seconds, organization, quality)"
                    " VALUES (?, ?, '', 'model-a', ?, ?, 600, ?, 'observed')",
                    (run, session, ago(hours=3), ago(hours=1), worked_for),
                )
            readings = (
                samples.Reading(
                    "poll",
                    ago(hours=6),
                    (samples.Window("five_hour", 30.0, ago(hours=4)),),
                    week_seat,
                    organization=organization,
                    account_uuid=account,
                    plan="Max",
                ),
                samples.Reading(
                    "poll",
                    ago(hours=1),
                    (
                        samples.Window("five_hour", 20.0, five_reset),
                        samples.Window("week", 41.0, week_reset),
                        samples.Window("week_model", 12.5, week_reset, model="model-a"),
                        samples.Window("extra_usage", None, None, amount=4.0, currency="USD"),
                    ),
                    week_seat,
                    organization=organization,
                    account_uuid=account,
                    plan="Max",
                ),
                samples.Reading(
                    "poll",
                    ago(minutes=5),
                    (samples.Window("five_hour", 50.0, five_reset),),
                    week_seat,
                    organization=organization,
                    account_uuid=account,
                    plan="Max",
                ),
                samples.Reading(
                    "statusline",
                    ago(minutes=2),
                    (samples.Window("week", 64.0, seat_reset),),
                    samples.seat_for_week(seat_reset),
                    session_id="sess-seat",
                ),
            )
            for reading in readings:
                samples.record(conn, reading, now=moment)
            conn.commit()
        finally:
            conn.close()
        asked = urlencode(
            {
                "account": f"{organization}/{account}",
                "kind": "five_hour",
                "before": (moment - timedelta(hours=3)).isoformat(),
                "utc_offset": "180",
            }
        )
        with (
            mock.patch.object(analytics_quota, "read", partial(analytics_quota.read, now=moment)),
            mock.patch.object(analytics_quota, "past", partial(analytics_quota.past, now=moment)),
        ):
            return {
                "analytics-quota": self.http("/api/analytics/quota?utc_offset=180"),
                "analytics-quota-window": self.http(f"/api/analytics/quota/window?{asked}"),
            }

    def live_frame(self) -> dict:
        """The frame a pin answers with: the pinned card, a waiting row, a quiet one under a goal."""

        quiet = QUIET_SESSION
        conn = store.connect()
        try:
            goal = str(
                service.create_work_item(conn, space=SPACE, title="Live goal", kind="goal")[
                    "reference"
                ]
            )
            task = str(
                service.create_work_item(conn, space=SPACE, title="Quiet task", parent=goal)[
                    "reference"
                ]
            )
            with calls.bind(
                calls.Identity(
                    state=calls.CONFIRMED,
                    source=calls.CLAUDE_HOOK,
                    session_id=quiet,
                    tool_use_id="t",
                    client="claude",
                ),
                "claim_work_item",
            ):
                service.claim_work_item(conn, task)
            sessions.record_place(
                conn,
                quiet,
                opened_in="terminal",
                opened_host="",
                opened_folder="",
                host_session_id="",
                current=True,
            )
            # Silent for two days: past the day that makes a row quiet, within the lease.
            conn.execute(
                "UPDATE sessions SET last_seen = strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-2 days')"
                " WHERE id = ?",
                (quiet,),
            )
            # A session on no item, waiting since its turn ended, named by its transcript.
            apart = "6f1c2a8e-0000-4000-8000-000000000005"
            transcript = self.root / "apart.jsonl"
            transcript.write_bytes(b'{"type":"ai-title","aiTitle":"Contract session"}\n')
            for number, event in enumerate(("session-start", "user-prompt-submit", "stop")):
                record = normalize.lifecycle_event(
                    "claude",
                    event,
                    {
                        "session_id": apart,
                        "cwd": str(self.root / "checkout"),
                        "transcript_path": str(transcript),
                    },
                    event_uid=f"6f1c2a8e-0000-4000-8000-00000000010{number}",
                    occurred_at=datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%S.000Z"),
                )
                assert record is not None
                ingest.record(conn, record, delivery="direct")
            conn.commit()
        finally:
            conn.close()
        return self.http(
            "/api/planning/work-item/pin", {"id": self.reference, "pinned": True, "turns": True}
        )

    def tree(self) -> dict[str, object]:
        """Goals and stages with work under them, read as the board, the chain and the finder read.

        An accepted open goal and the stages filed under it stand in no state and derive one
        from the work under them; a goal and a stage not yet accepted stand in triage. The
        board reads the whole space, the chain the goal's tree and the place of a stage in it, and
        the finder the search.
        """

        conn = store.connect()
        try:

            def item(title: str, **fields: object) -> str:
                return str(
                    service.create_work_item(conn, space=SPACE, title=title, **fields)["reference"]
                )

            goal = item("Tree goal", kind="goal", acceptance="assignment")
            # A label of a stage: the space's own, and none of its tasks'.
            stage = item("Tree stage", kind="stage", parent=goal, labels=["nested"])
            nested = item("Tree nested stage", kind="stage", parent=stage)
            # The goal and both stages above it read this project from it.
            held = item("Tree work in the nested stage", parent=nested, projects=[PROJECT])
            service.transition_work_item(conn, held, "blocked", reason="The `licence` is unsigned.")
            # Left ready with its outcome written: the board reads its mark.
            left = item("Tree work under the stage", parent=stage)
            service.set_summary(conn, left, {"done": "Written.", "next": "Nothing."})
            finished = item("Tree work finished under the goal", parent=goal)
            service.set_summary(conn, finished, {"done": "Finished.", "next": "Nothing."})
            service.transition_work_item(conn, finished, "done", acceptance="assignment")
            self.tree_refs = {"goal": goal, "stage": stage, "finished": finished}
            waiting = item("Tree goal not accepted yet", kind="goal")
            loose = item("Tree stage not accepted yet", kind="stage", parent=waiting)
            item("Tree work under the stage not accepted", parent=loose)
            # A review saw the goal and left it waiting: the board reads its mark, and the
            # items of the stack nobody marked read theirs as empty.
            service.mark_triage(conn, waiting, True, author="worker-a")
            conn.commit()
        finally:
            conn.close()
        # The board reads the whole space: narrowed by its project, it would keep only the
        # items naming it.
        model = self.http(f"/api/planning?{urlencode(self.space_ref)}")
        # A digest of the whole answer, ids and instants included, which change run to run.
        _settle(model)
        space = self.http(f"/api/planning/space?{urlencode(self.space_ref)}")
        _order_moves(space["workflow"])
        parents = self.http(f"/api/planning/space/parents?{urlencode(self.space_ref)}")
        due = self.triage_due()
        found = self.http(f"/api/modules/planning/search?{urlencode({'q': 'Tree', 'limit': '50'})}")
        # Equal matches stand in the order of their ids, which change run to run.
        found["items"].sort(key=lambda hit: int(hit["item"]["reference"].split("-")[1]))
        return {
            "planning-read-model": model,
            "planning-space": space,
            "planning-space-parents": parents,
            "requests-triage-due": due,
            "planning-chain-tree": self.http(
                f"/api/planning/work-item/chain?{urlencode({'id': goal, 'scope': 'tree'})}"
            ),
            # A stage's own chain says what stands over it.
            "planning-chain-place": self.http(
                f"/api/planning/work-item/chain?{urlencode({'id': nested, 'scope': 'chain'})}"
            ),
            "planning-search": found,
        }

    def triage_due(self) -> dict[str, object]:
        """The space's open questions as they read beside the board just read, with the line
        «time to triage» for its stack: the space's count is one for this read alone, so the
        line stands, and it inherits again after it, so no answer after this one reads it."""

        def count(value: int | None) -> None:
            conn = store.connect()
            try:
                space = read_model.space_identity(conn, SPACE)
                participation.write_value(conn, space, "triage_count", value)
                conn.commit()
            finally:
                conn.close()

        count(1)
        try:
            return self.http(f"/api/modules/planning/requests?{self.scope(limit='1')}")
        finally:
            count(None)

    def volumes(self) -> dict[str, object]:
        """What stands in the space, in its project and in the space filtered to its tasks
        with a label, over the days around today, and what the tree's goal and stage took:
        work on the goal, on a task done and on one cancelled under it, and on a task under
        the stage, labelled, one of its rows of no known price."""

        conn = store.connect()
        try:
            goal = self.tree_refs["goal"]
            cancelled = str(
                service.create_work_item(
                    conn, space=SPACE, title="Tree work cancelled under the goal", parent=goal
                )["reference"]
            )
            service.set_summary(conn, cancelled, {"done": "Not needed.", "next": "Nothing."})
            service.transition_work_item(conn, cancelled, "cancelled", acceptance="assignment")
            # Outside goals, a task of the project with a label; and a commit on no card, made
            # now, so the flow's period around today holds it whatever the day.
            service.create_work_item(
                conn,
                space=SPACE,
                title="Work of the project outside goals",
                labels=["ui"],
                projects=[PROJECT],
            )
            made = datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
            conn.execute(
                "INSERT INTO commits(project_id, hash, subject, committed_at, session_id, client,"
                " reported_at) VALUES (?, ?, 'feat: on no card', ?, 'sess-goal', 'claude', ?)",
                (PROJECT, "c" * 40, made, made),
            )
            under_stage = conn.execute(
                "SELECT work_item_id FROM work_items WHERE title = 'Tree work under the stage'"
            ).fetchone()[0]
            # The filtered read keeps it, so its goal and stage add up its work alone.
            conn.execute(
                'UPDATE work_items SET labels = \'["ui", "nested"]\' WHERE work_item_id = ?',
                (under_stage,),
            )
            # The last to move under the goal and under its stage, whichever second the writes fell on.
            later = datetime.now(UTC) + timedelta(minutes=1)
            conn.execute(
                "INSERT INTO work_item_comments(work_item_id, author, body, created_at)"
                " VALUES (?, 'claude', 'The last to move.', ?)",
                (under_stage, later.strftime("%Y-%m-%dT%H:%M:%SZ")),
            )
            run = conn.execute(
                "INSERT INTO usage_runs(session_id, agent_id, client, path, first_at, last_at,"
                " read_at) VALUES ('sess-goal', '', 'claude', 'goal.jsonl', ?, ?, ?)",
                ("2026-11-14T10:00:00.000Z",) * 3,
            ).lastrowid
            for start, work_item, cost in (
                ("10:00", read_model.item_row(conn, goal)["work_item_id"], 0.5),
                (
                    "10:10",
                    read_model.item_row(conn, self.tree_refs["finished"])["work_item_id"],
                    1.0,
                ),
                ("10:20", read_model.item_row(conn, cancelled)["work_item_id"], 0.25),
                ("10:30", under_stage, None),
            ):
                conn.execute(
                    "INSERT INTO usage_segments(run_id, session_id, model, started_at, ended_at,"
                    " seconds, work_item_id, input_tokens, output_tokens, estimated_api_cost_usd,"
                    " quality) VALUES (?, 'sess-goal', 'claude-opus-5-5', ?, ?, 300, ?, 40, 8, ?,"
                    " 'observed')",
                    (
                        run,
                        f"2026-11-14T{start}:00.000Z",
                        f"2026-11-14T{start[:3]}{int(start[3:]) + 5:02d}:00.000Z",
                        work_item,
                        cost,
                    ),
                )
            conn.commit()
        finally:
            conn.close()
        # Today on the caller's clock, so the work made now falls on the same day of the flow
        # whatever the hour.
        today = (datetime.now(UTC) + timedelta(minutes=180)).date()
        period = {
            "from": (today - timedelta(days=7)).isoformat(),
            "to": (today + timedelta(days=2)).isoformat(),
            "utc_offset": "180",
        }
        return {
            "volumes-space": self.http(f"/api/planning/volumes?{self.scope(**period)}"),
            "volumes-project": self.http(
                f"/api/planning/volumes?{self.scope(project_id=PROJECT, **period)}"
            ),
            # Every space at once: each category says which of them its cards lie in.
            "volumes-everywhere": self.http(
                f"/api/planning/volumes?{urlencode({'scope_kind': 'global', **period})}"
            ),
            # The space's tasks with the label `ui`, of either of two kinds.
            "volumes-filtered": self.http(
                f"/api/planning/volumes?{self.scope(**period)}&"
                + urlencode([("kind", "task"), ("kind", "bug"), ("label", "ui")])
            ),
            "goal-volumes": self.http(
                "/api/planning/goal-volumes?"
                + urlencode([("id", self.tree_refs["goal"]), ("id", self.tree_refs["stage"])])
            ),
        }

    def plan_facts(self) -> dict[str, object]:
        """A task estimated twice and one of its steps, and how the estimates of the space went:
        twenty closed tasks, the fewest that are compared, each planned at ten minutes and done
        in five of the hour it stood open. One is of the project, the others of none."""

        who = calls.Identity(
            state=calls.CONFIRMED,
            source=calls.CLAUDE_HOOK,
            session_id="6f1c2a8e-0000-4000-8000-000000000001",
            agent_id=None,
            tool_use_id="t",
            client="claude",
        )
        conn = store.connect()
        try:
            open_task = self.titled(conn, "Task estimated twice")
            service.set_checklist(conn, open_task, ["A step of its own"])
            [step] = service.get_work_item(conn, open_task)["checklist"]
            for minutes in (45, 30):
                with calls.bind(who, "claim_work_item"):
                    service.claim_work_item(conn, open_task, estimate_minutes=minutes)
            with calls.bind(who, "claim_work_item_checklist_item"):
                service.claim_checklist_item(conn, open_task, step["id"], estimate_minutes=5)
            closed = [
                self.titled(conn, "Task that kept to its plan", (PROJECT,)),
                *(self.titled(conn, f"Task {at} that kept to its plan") for at in range(2, 21)),
            ]
            for reference in closed:
                self.keep_to_plan(conn, reference, who)
            conn.commit()
        finally:
            conn.close()
        path = "/api/planning/work-item/plan-fact"
        read = self.http(f"{path}?{urlencode({'id': open_task})}")
        # Up to now, so another number on every run.
        read["plan_fact"]["calendar_seconds"] = 3600.0
        return {
            "plan-fact-item": read,
            "plan-fact-closed-item": self.http(f"{path}?{urlencode({'id': closed[0]})}"),
            "plan-fact": self.http(f"/api/planning/plan-fact?{self.scope()}"),
        }

    @staticmethod
    def titled(conn: sqlite3.Connection, title: str, projects: tuple[str, ...] = ()) -> str:
        """The number of a new task of the space."""

        return str(
            service.create_work_item(conn, space=SPACE, title=title, projects=[*projects])[
                "reference"
            ]
        )

    @staticmethod
    def keep_to_plan(conn: sqlite3.Connection, reference: str, who: calls.Identity) -> None:
        """Take a task at ten minutes and close it an hour later, five minutes of work in."""

        service.set_summary(conn, reference, {"done": "Kept to it.", "next": "Nothing."})
        taken = datetime(2026, 11, 20, 10, tzinfo=UTC)
        with mock.patch.object(utc, "now", return_value=taken), calls.bind(who, "claim_work_item"):
            service.claim_work_item(conn, reference, estimate_minutes=10)
        with (
            mock.patch.object(utc, "now", return_value=taken + timedelta(hours=1)),
            calls.bind(who, "apply_work_item_changes"),
        ):
            service.transition_work_item(conn, reference, "completed")
        item = read_model.item_row(conn, reference)["work_item_id"]
        # An event takes its moment from the store's clock, not from the one above.
        for action, hour in (("claimed", 10), ("transitioned", 11)):
            conn.execute(
                "UPDATE work_item_events SET created_at = ? WHERE work_item_id = ? AND action = ?",
                (f"2026-11-20T{hour}:00:00Z", item, action),
            )
        conn.execute(
            "INSERT INTO usage_segments(run_id, session_id, model, effort, started_at,"
            " ended_at, seconds, work_item_id, input_tokens, quality)"
            " SELECT MIN(id), ?, 'claude-opus-5-5', 'high', '2026-11-20T10:05:00.000Z',"
            " '2026-11-20T10:10:00.000Z', 300, ?, 40, 'observed' FROM usage_runs",
            (who.session_id, item),
        )

    def open_plans(self) -> dict[str, object]:
        """What a click is told to do: each form of a plan, for the files `documents` wrote."""

        session = "6f1c2a8e-0000-4000-8000-000000000001"
        finished = "6f1c2a8e-0000-4000-8000-000000000002"
        silent = "6f1c2a8e-0000-4000-8000-000000000003"
        conn = store.connect()
        try:
            sessions.record_place(
                conn,
                session,
                opened_in="ide",
                opened_host="vscode",
                opened_folder=str(self.root),
                host_session_id="",
                current=True,
            )
            # A client that crashed long ago: its row still says it runs.
            conn.execute(
                "INSERT INTO sessions(id, client, status, opened_in, opened_folder, cwd, last_seen)"
                " VALUES (?, 'claude', 'active', 'terminal', ?, ?, '2020-01-02T03:04:05Z')",
                (silent, str(self.root), str(self.root)),
            )
            conn.commit()
        finally:
            conn.close()

        def plan(**query: str) -> dict:
            return self.http(f"/api/open-plan?{urlencode(query)}")

        where = {"project": PROJECT}
        note = {**where, "target": "file", "path": "docs/a.ts", "line": "4"}
        return {
            "open-places": self.http("/api/open-places"),
            "open-plan-session": plan(target="session", session=session, surface="browser"),
            "open-plan-session-desktop": plan(target="session", session=session, surface="desktop"),
            "open-plan-copy": plan(target="session", session=finished, surface="browser"),
            "open-plan-silent": plan(target="session", session=silent, surface="browser"),
            "open-plan-silent-desktop": plan(target="session", session=silent, surface="desktop"),
            "open-plan-no-session": plan(target="session", session="absent", surface="browser"),
            "open-plan-file": plan(**note, surface="browser"),
            "open-plan-file-desktop": plan(**note, surface="desktop"),
            "open-plan-folder": plan(**where, target="folder", path="docs", surface="browser"),
            "open-plan-refused": plan(**where, target="file", path="../x.md", surface="browser"),
            "open-vocabulary": {
                "places": session_open.OPEN_PLACES,
                "reasons": session_open.REASONS,
                "path_refusals": session_open.PATH_REFUSALS,
                "states": session_open.STATES,
                "steps": session_open.STEP_KINDS,
            },
        }

    def written(self) -> dict[str, object]:
        """Writes of a card as the interface sends them, and what the server answers.

        A goal's cancel through the batch route is refused with the list of what it closes,
        named by its step as every refused batch step is; a close without a summary is
        refused by its guard the same way; and a commit attached to a card nobody wrote to
        since it was filed answers that card at revision 0.
        """

        conn = store.connect()
        try:

            def item(title: str, **fields: object) -> str:
                return str(
                    service.create_work_item(conn, space=SPACE, title=title, **fields)["reference"]
                )

            goal = item("Goal to cancel", kind="goal", acceptance="assignment")
            under = item("Work under the goal to cancel", parent=goal)
            waiting = item("Work outside that waits on it")
            service.link_work_items(conn, under, waiting, "blocks")
            unsummarized = item("Work closed without a summary")
            fresh = item("Card a commit is attached to")
            closed = item("Work closed on the board")
            service.set_summary(conn, closed, {"done": "Closed.", "next": "Nothing."})
            put_off = item("Work put off until the closed one")
            service.defer_work_item(conn, put_off, until=closed, reason="After it")
            made = "2026-01-02T03:04:05Z"
            conn.execute(
                "INSERT INTO commits(project_id, hash, subject, committed_at, session_id, client,"
                " reported_at) VALUES (?, ?, 'fix: attached by hand', ?, 'sess-attach', 'claude',"
                " ?)",
                (PROJECT, "d" * 40, made, made),
            )
            conn.commit()
        finally:
            conn.close()
        apply = "/api/planning/work-item/apply"
        return {
            "refusal-cancel-list": self.refusal(
                apply,
                {
                    "author": "user",
                    "id": goal,
                    "summary": {"done": "Cancelled.", "next": "Nothing: it was cancelled."},
                    "transition": {"state": "cancelled", "reason": "The plan changed"},
                },
            ),
            "refusal-apply-step": self.refusal(
                apply,
                {
                    "author": "user",
                    "id": unsummarized,
                    "expected_revision": 0,
                    "transition": {"state": "done"},
                },
            ),
            "commit-attached": self.http(
                "/api/planning/work-item/commit",
                {"reference": fresh, "repository": PROJECT, "hash": "d" * 40},
            ),
            "transition-brought-back": self.http(
                "/api/planning/work-item/transition",
                {"author": "user", "id": closed, "state": "done"},
            ),
        }

    def answers(self) -> dict[str, object]:
        """Build the discussion and the questions, then read them as each reader does."""

        ref = self.reference
        told = self.tool("create_work_item", space=SPACE, title="Told card")["reference"]
        agent_root = self.tool(
            "apply_work_item_changes",
            id=ref,
            comment={"body": "The export leaves out claims.", "awaits_reply": True},
        )
        # A person's reply that tells another card, and that card's description telling this one.
        reply = self.http(
            "/api/planning/work-item/comment",
            {
                "id": ref,
                "body": f"Only the claims, the steps are there; {told} has them.",
                "author": "user",
                "reply_to": agent_root["applied"]["comment"]["comment_id"],
                "mentions": [told],
            },
        )
        described = self.http(
            "/api/planning/work-item/update",
            {"id": told, "description": f"Waits on {ref} first.", "mentions": [ref]},
        )
        self.tool(
            "apply_work_item_changes",
            id=ref,
            comment={"body": "Then the claims go in next.", "reply_to": reply["comment_id"]},
        )
        self.http(
            "/api/planning/work-item/comment",
            {"id": ref, "body": "Is the old route still served?", "author": "user"},
        )
        asked = self.tool(
            "create_work_item_request",
            id=ref,
            kind="decision",
            prompt="Which path do the comments take?",
            fields=[CHOICE, MULTI, BOOLEAN],
            author="asking-agent",
        )
        first = self.http(
            "/api/planning/request/answer",
            {
                "id": asked["request_id"],
                "expected_revision": asked["revision"],
                "author": "user",
                "answers": {"path": "drop", "areas": ["api"]},
                "note": "For now.",
            },
        )
        self.tool(
            "answer_work_item_request",
            id=asked["request_id"],
            change=True,
            expected_revision=first["revision"],
            author="codex",
            answers={"path": "keep", "areas": ["api", "web"]},
            own={"sure": "Once the export carries them"},
            field_notes={"path": "It costs nothing now"},
            note="The owner asked for the change.",
        )
        self.tool(
            "apply_work_item_changes",
            id=ref,
            comment={
                "body": "Does the second option include the docs?",
                "reply_to_request": asked["request_id"],
            },
        )
        self.http(
            "/api/planning/work-item/comment",
            {
                "id": ref,
                "body": "Yes, the docs too.",
                "author": "user",
                "reply_to_request": asked["request_id"],
            },
        )
        pending = self.tool(
            "create_work_item_request",
            id=ref,
            kind="question",
            prompt="Why does the card read flat?",
            fields=[TEXT],
            author="asking-agent",
        )
        # A list under an agent's comment: a question with the comment it stands under.
        self.tool(
            "apply_work_item_changes",
            id=ref,
            comment={
                "body": "Two places misfire.",
                "list": {
                    "label": "What to take on",
                    "options": [
                        {"id": "a", "label": "Widen the check", "recommended": True},
                        {"id": "b", "label": "Fix the docs", "description": "The two pages."},
                    ],
                },
            },
        )
        self.subscriber(ref)
        executors = self.executor_card()
        return {
            "comment-reply": reply,
            "description-told": described,
            "card": self.http(f"/api/modules/planning/work-item?{self.scope(reference=ref)}"),
            "card-executors": executors,
            "card-goal": self.goal_card(),
            "card-brief": self.http(
                f"/api/modules/planning/work-item?{self.scope(reference=ref, brief='true')}"
            ),
            "requests": self.http(
                f"/api/modules/planning/requests?{self.scope(reference=ref, limit='100')}"
            ),
            "request-answered": self.http(
                f"/api/modules/planning/request?{self.scope(id=asked['request_id'])}"
            ),
            "request-pending": self.http(
                f"/api/modules/planning/request?{self.scope(id=pending['request_id'])}"
            ),
            "mcp-get-work-item": self.tool("get_work_item", id=ref),
            "mcp-get-work-item-thread": self.tool(
                "get_work_item", id=ref, thread=agent_root["applied"]["comment"]["comment_id"]
            ),
            **self.documents(),
            **self.open_plans(),
            "live-frame": self.live_frame(),
            # A session the store knows, and one it has no record of, which is left out.
            "session-names": self.http(
                "/api/planning/sessions?"
                + urlencode([("session_id", QUIET_SESSION), ("session_id", "absent")])
            ),
            **self.usage(),
            "doctor-vocabulary": {"quota": _doctor_quota_codes(), "commit": _doctor_commit_codes()},
            **self.quota(),
            # Last, so the references the answers above name stay theirs.
            **self.tree(),
            "request-session-gone": self.session_gone(),
            **self.put_off(),
            **self.converted(),
            "request-proposed-goal": self.proposed_goal(),
            # After every item above, so it counts the space as the answers left it.
            **self.volumes(),
            # The directory the shell reads before it draws anything.
            "planning-portfolio": self.http(
                "/api/platform/planning?scope_kind=global&directory_only=true&without_numbers=true"
            ),
            # After the counts above, which the group's goal and findings would change.
            "request-triage-group": self.triage_group(),
            # Last: its launch place changes the space every answer above reads.
            **self.participation(),
            # After every other, so the ids it names first take no number another file holds.
            "card-in-goal-brief": self.http(
                f"/api/modules/planning/work-item?{self.scope(reference=self.in_goal, brief='true')}"
            ),
            # A space of its own, after them all, so it changes no answer above.
            "closed-in-period": closed_in_period(
                self.http, self.space_ref["data_scope_id"], _settle
            ),
            # What the work above came to, as the home page lists it.
            "outcomes": self.http("/api/planning/outcomes?utc_offset=180&rows=8"),
            "activity-course": self.http("/api/planning/activity?list=course&limit=30"),
            # After them all too: the cards it files take numbers no answer above holds.
            **self.written(),
            # After them all as well, for the same reason: work put off until new comments.
            **self.counted(),
            # The decisions the agents took on their own in the answers above, each with the
            # key its line was composed of, and every key the service composes.
            "decisions": self.http(f"/api/planning/decisions?{urlencode({'space': SPACE})}"),
            "composed-texts": {
                "questions": {
                    key: [*names, *composed.READ_WITH.get(key, ())]
                    for key, names in composed.QUESTIONS.items()
                },
                "decisions": {key: list(names) for key, names in composed.DECISIONS.items()},
                "watches": {key: list(names) for key, names in composed.WATCHES.items()},
                "waits": {key: list(names) for key, names in composed.WAITS.items()},
                "seen": {key: list(names) for key, names in composed.SEEN.items()},
                "check_errors": {key: list(names) for key, names in composed.CHECK_ERRORS.items()},
                "outcomes": {key: list(names) for key, names in composed.OUTCOMES.items()},
                "outcome_acts": {key: list(names) for key, names in composed.OUTCOME_ACTS.items()},
                "actions": {key: list(names) for key, names in composed.ACTIONS.items()},
            },
            # Last, so no reference an answer above names moves.
            **self.watched(),
            # Last of all: the two cards it files take numbers no answer above holds.
            **self.option_actions(),
            # After even those, for the same reason: a goal that waits, and a task under it.
            **self.on_word(),
            # Reads alone, so they change none of the above and read the store all of it left.
            **plain_reads(self.http, ref, self.tree_refs["goal"]),
            # The item it creates takes a number no answer above holds.
            "created-from-text": self.http(
                "/api/planning/work-items",
                {
                    "author": "user",
                    "space": SPACE,
                    "title": "Found in the card's text",
                    "checklist": ["The passage is dealt with"],
                    "links": [{"other": ref, "kind": "discovered-from"}],
                },
            ),
            # After all of them: it makes the project's folder a repository.
            **reference_reads(self.http, self.root, PROJECT, ref, QUIET_SESSION),
            **self.at_work(),
            # A card of its own, after the reads of the whole store.
            **self.carried_over(),
            **self.came_back(),
            # Two tasks agents estimated, after every read their numbers would move.
            **self.plan_facts(),
            # A card of its own that came last, so it moves no number above.
            **self.unblocked(),
            # It sets the space's participation, which every read above reads.
            **self.put_off_asked(),
            # Under what that set, and with every number above taken.
            **outside_reads_of(self.http, self.tool, self.scope()),
            # Cards of their own, which nothing after them reads.
            **self.others_finished(),
            **self.circled(),
            # Two cards of their own, last for the same reason.
            **self.left_waiting(),
            **script_reads(self.http, self.tool, self.scope()),
            **answer_writes(self.http, self.tool, self.space_ref),
        }

    def at_work(self) -> dict[str, dict]:
        """The board with what is said of each task at work, and the cards of two such tasks."""

        answers = work_reads(self.http, self.space_ref, PROJECT, QUIET_SESSION)
        _settle(answers["planning-read-model-work"])
        return answers


def _settle(model: dict) -> None:
    """A board's read as its file holds it: its digest, which changes run to run, as zeros."""

    model["revision"] = "0" * 64
    _order_moves(model["workflow"])


_QUOTA_CHECK = re.compile(r"quota-(?:statusline|mod|poll)")
_QUOTA_CODE = re.compile(r"quota-(?:statusline|mod|poll)(?:-[a-z]+)+")


def _doctor_quota_codes() -> list[str]:
    """Every presentation code a quota check of `valkama doctor` reports, read from its source.

    Each code is written out whole in `server/ops/doctor.py`, in its check or in the table
    of the poll's states, and the web holds its texts to this list. A `quota-` string there
    that is neither a check id nor a whole code is the start of a code built at run time,
    which a reading of the source would miss, so it stops the generation instead.
    """

    tree = ast.parse(Path(doctor.__file__).read_text(encoding="utf-8"))
    texts = {
        node.value
        for node in ast.walk(tree)
        if isinstance(node, ast.Constant)
        and isinstance(node.value, str)
        and node.value.startswith("quota-")
    }
    built = sorted(
        text for text in texts if not (_QUOTA_CHECK.fullmatch(text) or _QUOTA_CODE.fullmatch(text))
    )
    if built:
        raise ValueError(f"doctor.py builds a quota presentation code at run time: {built}")
    return sorted(text for text in texts if _QUOTA_CODE.fullmatch(text))


_RECORDS_CODE = re.compile(r"commit-records-[a-z]+(?:-[a-z]+)*")


def _doctor_commit_codes() -> list[str]:
    """Every presentation code the commit-hook and commit-records checks of `valkama doctor` report.

    The records' codes are written out whole in `server/ops/doctor.py`, and read from it. The
    hook's is built from the state the hook reads as, `commit-hook-{state}`, and every such
    state is one of `git_hook.STATES`, so those are the hook's codes.
    """

    tree = ast.parse(Path(doctor.__file__).read_text(encoding="utf-8"))
    records = {
        node.value
        for node in ast.walk(tree)
        if isinstance(node, ast.Constant)
        and isinstance(node.value, str)
        and _RECORDS_CODE.fullmatch(node.value)
    }
    if not records:
        raise ValueError("doctor.py writes no commit-records presentation code")
    return sorted([*(f"commit-hook-{state}" for state in git_hook.STATES), *records])


def _everything_but_cursor() -> url_schemes.Installed:
    """A plan reads the machine, and a fixture must not depend on which one wrote it."""

    return url_schemes.Installed(
        schemes=frozenset(url_schemes.SCHEMES) - {"cursor"},
        extensions=frozenset(
            (editor, extension)
            for editor in url_schemes.EDITOR_HOMES
            for extension in (url_schemes.CLAUDE_EXTENSION, url_schemes.CODEX_EXTENSION)
        ),
        terminal=True,
    )


#: The files whose scenario writes these fields' moments and days itself, so they stay as
#: written: a card's own moment, and the days of a period the scenario names.
_KEPT_MOMENTS = {"closed-in-period": frozenset({"closed_at", "day"})}


#: Windows display languages, as LANGIDs.
RUSSIAN, ENGLISH = 0x0419, 0x0409


def generate() -> dict[str, str]:
    """Every fixture as the server answers now, by file name, as the file's text."""

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as directory:
        # Resolved, as `documents` resolves a root: TEMP may be in the 8.3 form.
        root = Path(directory).resolve()
        environment = {
            "VALKAMA_DB": str(root / "store.sqlite3"),
            "HOME": str(root),
            "USERPROFILE": str(root),
            # The address an answer carries names the port; a machine may set another.
            "VALKAMA_PORT": "8642",
        }
        registry = root / "projects.json"
        with (
            mock.patch.dict(os.environ, environment),
            mock.patch.object(project_registry, "_read_registry_bytes", registry.read_bytes),
            mock.patch.object(url_schemes, "detect", _everything_but_cursor),
            # The language of whoever runs this decides the words of an alert nobody set.
            mock.patch.object(alert_settings, "_windows_ui_language", return_value=RUSSIAN),
            mock.patch.object(alert_settings.locale, "getlocale", return_value=("ru_RU", "UTF-8")),
            temporary_drive(root),
        ):
            scenario = _Scenario(root)
            try:
                answers = scenario.answers()
            finally:
                scenario.close()
        normalize = _Normalizer(root)
        written: dict[str, str] = {}
        for name, answer in answers.items():
            normalize.kept = _KEPT_MOMENTS.get(name, frozenset())
            written[f"{name}.json"] = (
                json.dumps(normalize(answer), indent=2, ensure_ascii=False) + "\n"
            )
        return written


def write() -> None:
    """Refresh the committed fixtures; a generation that fails leaves them as they are."""

    fresh = generate()
    FIXTURES.mkdir(parents=True, exist_ok=True)
    for stale in FIXTURES.glob("*.json"):
        stale.unlink()
    for name, text in fresh.items():
        (FIXTURES / name).write_bytes(text.encode())


class ServerFixtureTests(unittest.TestCase):
    def test_the_committed_fixtures_are_what_the_server_answers(self) -> None:
        fresh = generate()
        committed = {
            path.name: path.read_bytes().decode().replace("\r\n", "\n")
            for path in FIXTURES.glob("*.json")
        }
        self.assertEqual(
            sorted(fresh),
            sorted(committed),
            "refresh with: python -m tests.test_web_contract_fixtures --write",
        )
        for name, text in fresh.items():
            with self.subTest(fixture=name):
                self.assertEqual(
                    json.loads(text),
                    json.loads(committed[name]),
                    "the server answers differently; refresh with:"
                    " python -m tests.test_web_contract_fixtures --write",
                )

    def test_generating_twice_gives_the_same_text_whatever_the_machine_speaks(self) -> None:
        with mock.patch.object(alert_settings, "_windows_ui_language", return_value=ENGLISH):
            on_another_machine = generate()
        self.assertEqual(on_another_machine, generate())

    def test_the_analytics_answer_has_the_shape_its_page_reads(self) -> None:
        # The page's strict schema reads this fixture too (`web/tests/serverFixtures.test.ts`);
        # the shape is held here as well, so a change of the answer fails on this side first.
        answer = json.loads((FIXTURES / "analytics-usage.json").read_text(encoding="utf-8"))
        self.assertEqual({"interface_version", "usage"}, set(answer))
        self.assertEqual("valkama-analytics-api", answer["interface_version"])
        usage = answer["usage"]
        measures = {
            "agent_seconds",
            "estimated_seconds",
            "quality",
            "tokens",
            "estimated_api_cost_usd",
            "unpriced_tokens",
        }
        self.assertEqual(
            {
                "period",
                "group_by",
                "cost_basis",
                "last_event_at",
                "total",
                "rows",
                "unplaced",
                "series",
                "comparison",
            },
            set(usage),
        )
        self.assertEqual({"from", "to", "step", "utc_offset"}, set(usage["period"]))
        self.assertEqual(["work_item", "model"], usage["group_by"])
        self.assertEqual(measures | {"unpriced_models"}, set(usage["total"]))
        self.assertEqual(3, len(usage["rows"]))
        for row in usage["rows"]:
            self.assertEqual(measures | {"group"}, set(row))
            self.assertEqual(
                {"id", "unknown", "reference", "title", "kind"}, set(row["group"]["work_item"])
            )
            self.assertEqual({"id", "unknown"}, set(row["group"]["model"]))
        self.assertEqual(2, len(usage["series"]))
        for point in usage["series"]:
            self.assertEqual(measures | {"start", "end", "groups"}, set(point))
            for group in point["groups"]:
                self.assertEqual({"work_item", "model"}, set(group["group"]))
        self.assertEqual({"period", "total", "rows", "unplaced"}, set(usage["comparison"]))
        # Not narrowed to an account, the read leaves out no account's unplaced work.
        self.assertIsNone(usage["unplaced"])
        self.assertIsNone(usage["comparison"]["unplaced"])
        self.assertNotIn("quota", json.dumps(answer))

    def test_an_answer_narrowed_to_an_account_has_its_unplaced_work_beside(self) -> None:
        answer = json.loads((FIXTURES / "analytics-usage-account.json").read_text(encoding="utf-8"))
        usage = answer["usage"]
        total_keys = set(usage["total"])
        for unplaced in (usage["unplaced"], usage["comparison"]["unplaced"]):
            self.assertEqual({"total", "rows"}, set(unplaced))
            self.assertEqual(total_keys, set(unplaced["total"]))
        before = usage["comparison"]["unplaced"]
        self.assertEqual(1, len(before["rows"]))
        self.assertEqual(set(usage["rows"][0]), set(before["rows"][0]))
        self.assertEqual({"model"}, set(before["rows"][0]["group"]))


if __name__ == "__main__":
    if sys.argv[1:] == ["--write"]:
        write()
    else:
        unittest.main()
