"""Whether a session may take an item, answered before it launches a worker on it.

The answer is the claim's own. `refusal` makes the claim on a connection that cannot
write: whatever stops the claim is raised before its first write, and a claim nothing
stops fails at that write, which SQLite refuses. So no rule about who may take what is
repeated here, and a guard added to `service.claim_work_item` counts at once. The one it
answers itself is the estimate the owner may require: the worker names its own as it claims.
"""

from __future__ import annotations

import sqlite3

from . import calls, model, named_estimates, service

#: What a claim that nothing refused ends with on a read-only connection.
_READONLY = sqlite3.SQLITE_READONLY


def refusal(conn: sqlite3.Connection, reference: str, session_id: str) -> str | None:
    """Why the session's claim of `reference` would be refused, or None when it would hold.

    `conn` is opened read-only and has no transaction open. The caller is the session's own
    conversation, which answers for all its agents: what any of them holds is no obstacle
    to handing the item on.
    """

    identity = calls.Identity(calls.CONFIRMED, calls.CLAUDE_PAIR, session_id, client="claude")
    # A read transaction: the claim asks for the write lock only outside one.
    conn.execute("BEGIN")
    try:
        with calls.bind(identity, "claim_work_item"):
            service.claim_work_item(conn, reference, estimate_minutes=named_estimates.LEAST)
    except model.PlanningError as refused:
        return str(refused)
    except sqlite3.OperationalError as error:
        # The primary code: SQLite reports several extended ones of it.
        if error.sqlite_errorcode & 0xFF != _READONLY:
            raise
        return None
    finally:
        conn.execute("ROLLBACK")
    raise RuntimeError("the check of a launch was given a connection that can write")
