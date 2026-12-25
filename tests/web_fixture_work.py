"""What a read says of the tasks at work, and of the commits a released one left behind.

`tests/test_web_contract_fixtures.py` keeps these with its other answers, and asks for them
last: the tasks they file take numbers no answer above holds.
"""

from __future__ import annotations

from collections.abc import Callable
from urllib.parse import urlencode

from server import store
from server.planning import calls, landings, service

_LEFT = {"state": landings.MISSING, "main": "main", "branches": ["draft"], "branches_total": 1}


def work_reads(
    http: Callable[[str], dict], space: dict[str, str], project: str, session: str
) -> dict[str, dict]:
    """Each answer by its fixture's name: `space` is a planning space's ref, and `session` one the
    store knows, which holds a task whose commit the main branch lacks and gave another back."""

    conn = store.connect()
    try:
        filed = []
        for number, title in enumerate(("Held until its merge", "Given back unmerged")):
            item = service.create_work_item(conn, space=space["space_key"], title=title)
            filed.append(str(item["reference"]))
            commit = (project, f"{number + 1:040x}")
            conn.execute(
                "INSERT INTO commits(project_id, hash, subject, reported_at)"
                " VALUES(?, ?, 'feat: draft', '2026-01-02T03:04:05Z')",
                commit,
            )
            conn.execute(
                # Long before the claim, so it is no sign of work under it.
                "INSERT INTO work_item_commits(work_item_id, commit_id, attached_by, created_at)"
                " VALUES(?, last_insert_rowid(), 'server', '2026-01-02T03:04:05.000Z')",
                (item["work_item_id"],),
            )
            landings.keep(conn, [(commit, _LEFT)], "2026-01-02T03:04:05Z")
        held, left = filed
        holder = calls.Identity(
            state=calls.CONFIRMED,
            source=calls.CLAUDE_HOOK,
            session_id=session,
            tool_use_id="t",
            client="claude",
        )
        with calls.bind(holder, "claim_work_item"):
            for reference in filed:
                service.claim_work_item(conn, reference)
            service.claim_work_item(conn, left, release=True)
        # The one that waits was found in the other and holds it back: a chain, a search and a
        # link each say of it what its own card says.
        for kind in ("blocks", "discovered-from"):
            service.link_work_items(conn, held, left, kind)
        conn.commit()
    finally:
        conn.close()

    def card(reference: str) -> dict:
        query = {"scope_kind": "space", **space, "reference": reference, "work": "true"}
        return http(f"/api/modules/planning/work-item?{urlencode(query)}")

    asked = dict.fromkeys(("member_reasons", "blocker_titles", "work"), "true")
    chain = {"id": left, "scope": "chain", **asked}
    search = {"q": "Held until", "limit": "50", "work": "true"}
    return {
        "planning-chain-work": http(f"/api/planning/work-item/chain?{urlencode(chain)}"),
        "planning-search-work": http(f"/api/modules/planning/search?{urlencode(search)}"),
        "planning-read-model-work": http(f"/api/planning?{urlencode({**space, 'work': 'true'})}"),
        "card-waiting": card(held),
        "card-given-back": card(left),
    }
