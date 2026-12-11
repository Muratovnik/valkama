"""Run a repeatable review exercise in a disposable planning store.

Run with python -m tests.review_demo. No listener, client registration or delivery.
"""

from __future__ import annotations

import json
import os
import sqlite3
import sys
import tempfile
from collections.abc import Iterator
from contextlib import closing, contextmanager
from pathlib import Path
from unittest.mock import patch

from server import store
from server.planning import api, calls, requests, service

_AGENT = calls.Identity(
    state=calls.CONFIRMED,
    source=calls.CODEX_META,
    session_id="019a3c2e-5b7d-7c11-9e0f-2f4b6d8a1c3e",
)
_APPLY = "/api/planning/work-item/apply"


def _fill(conn: sqlite3.Connection) -> None:
    def task(title: str) -> str:
        return service.create_work_item(
            conn, space="DEMO", title=title, state="ready", acceptance="assignment"
        )["reference"]

    def post(who: calls.Identity, path: str, **payload: object) -> dict:
        with calls.bind(who, path):
            reply = api.handle_post(conn, path, payload)
            conn.commit()
        if reply is None:
            raise ValueError("the review route was not found")
        return reply[1]

    def review(ref: str, check: str) -> str:
        post(
            _AGENT,
            _APPLY,
            id=ref,
            claim=True,
            checklist=[{"text": check, "done": True}],
            summary={"done": "Printed a sample label.", "next": "Check the label."},
        )
        result = post(_AGENT, _APPLY, id=ref, transition={"state": "review", "to_check": check})
        return result["applied"]["transition"]["review_request_id"]

    service.create_planning_space(conn, name="Museum labels", key="DEMO")
    blocker = task("Choose the language for the labels")
    batch = task("Print the complete set")
    first = task("Check the first proof")
    second = task("Check the narrow proof")
    post(_AGENT, _APPLY, id=blocker, links=[{"other": batch, "kind": "blocks"}])
    requests.create(
        conn,
        blocker,
        kind="question",
        prompt="Which language goes on the first line?",
        fields=[
            {"id": "first", "label": "Language", "type": "text", "required": True, "options": []}
        ],
    )
    review(first, "Read the date on the first proof.")
    question = review(second, "Check the artist's name fits on the narrow proof.")
    post(
        calls.browser(),
        "/api/planning/request/answer",
        id=question,
        expected_revision=requests.get(conn, question)["revision"],
        answers={"answer": "return"},
        note="The narrow label cuts off the last letter.",
    )


@contextmanager
def exercise() -> Iterator[sqlite3.Connection]:
    with tempfile.TemporaryDirectory() as home:
        db = str(Path(home) / "demo.sqlite3")
        with patch.dict(os.environ, {"VALKAMA_DB": db, "HOME": home, "USERPROFILE": home}):
            with closing(store.connect(db)) as conn:
                _fill(conn)
                yield conn


def preview(conn: sqlite3.Connection) -> list[dict]:
    rows = []
    for number in range(1, 5):
        ref = f"DEMO-{number}"
        item = service.get_work_item(conn, ref)
        questions = requests.of_item(conn, item["work_item_id"])
        rows.append(
            {
                "id": ref,
                "title": item["title"],
                "state": item["state"]["key"],
                "waits_for": [
                    link["reference"]
                    for link in item["links"]
                    if link["direction"] == "incoming" and link["kind"] == "blocks"
                ],
                "pending": [q["prompt"] for q in questions if q["status"] == "pending"],
                "feedback": [q["note"] for q in questions if q.get("note")],
            }
        )
    return rows


if __name__ == "__main__":
    with exercise() as connection:
        json.dump(preview(connection), sys.stdout, ensure_ascii=False, indent=2)
        sys.stdout.write("\n")
