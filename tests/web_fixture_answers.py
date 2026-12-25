"""What the server answers to the person's own answers, as the page that sent them reads it.

A read of a question never carries what its answer did: that stands on the answer to the write
alone, so a page that checks its reads against kept answers could still refuse what a press
brings back. `tests/test_web_contract_fixtures.py` keeps these with its other answers and asks for
them after those: the tasks they file take numbers no answer above holds.
"""

from __future__ import annotations

from collections.abc import Callable

from server import store
from server.planning import calls, questions, read_model, service

_ANSWER = "/api/modules/planning/request/answer"


def _in_review(goal: str | None, title: str, space: str) -> dict:
    """The open question of review of a new task under `goal`, which an agent finished."""

    agent = calls.Identity(
        state=calls.CONFIRMED,
        source=calls.CLAUDE_HOOK,
        session_id="6f1c2a8e-0000-4000-8000-0000000000fa",
        client="claude",
    )
    conn = store.connect()
    try:
        with calls.bind(agent, "apply_work_item_changes"):
            task = service.create_work_item(
                conn, space=space, title=title, parent=goal, acceptance="assignment"
            )
            reference = str(task["reference"])
            service.claim_work_item(conn, reference)
            service.set_summary(conn, reference, {"done": "Built.", "next": "Nothing."})
            service.transition_work_item(
                conn, reference, "review", to_check="Open the export and read it."
            )
        asked = questions.latest_asked(conn, str(task["work_item_id"]), "review")
        assert asked is not None
        conn.commit()
        return {"id": str(asked["request_id"]), "expected_revision": int(asked["revision"])}
    finally:
        conn.close()


def answer_writes(
    http: Callable[[str, dict], dict], tool: Callable[..., dict], space: dict[str, str]
) -> dict[str, dict]:
    """The answer that accepts the last open task of a goal, which leaves the goal awaiting its
    confirmation, and the one that returns another to work."""

    key = space["space_key"]
    goal = tool("create_work_item", space=key, title="Export goal", kind="goal")["reference"]
    conn = store.connect()
    try:
        service.transition_work_item(conn, str(goal), "ready", acceptance="assignment")
        conn.commit()
    finally:
        conn.close()

    def answer(question: dict, given: str, note: str = "") -> dict:
        said = {"answers": {"answer": given}, **({"note": note} if note else {})}
        return http(_ANSWER, {**space, **question, "author": "user", **said})

    accepted = _in_review(str(goal), "Write the export", key)
    returned = _in_review(None, "Read the export", key)
    return {
        "request-accepted-last": answer(accepted, "accept"),
        "request-returned": answer(returned, "return", "The header is missing."),
    }
