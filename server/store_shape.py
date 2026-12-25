"""A branch discriminator shared by full connections and the light hook path."""

from __future__ import annotations

from .store_identity import ownership

# The hooks must check the store generation without importing the full service.
# tests/test_hooks_statusline.py pins this against store.STORE_SCHEMA_VERSION.
SCHEMA_VERSION = 37

#: What the write-ahead log is cut back to once it has outgrown it. SQLite starts the
#: log over after each checkpoint that finishes, about every 4 MB, but never shortens the
#: file: a reader that stayed through a large write left it at its largest for good. At
#: sixteen times the usual size no ordinary write is ever cut, only what such a reader leaves.
JOURNAL_LIMIT_BYTES = 64 * 1024 * 1024

TYPE_CHECKING = False
if TYPE_CHECKING:
    import sqlite3


def limit_journal(conn: sqlite3.Connection) -> None:
    """Have this connection cut the log back to the limit when it starts it over.

    The setting is the connection's own: the store keeps none of it.
    """

    conn.execute(f"PRAGMA journal_size_limit={JOURNAL_LIMIT_BYTES}")


# The light hook cannot import the domain schemas. A contract test pins these
# names to their union, except for the four version-sensitive checks below.
HISTORY = frozenset(
    {
        "agent_decisions",
        "analytics_surface_uses",
        "analytics_tunnel_reads",
        "commits",
        "execution_events",
        "execution_sessions",
        "executions",
        "label_settings",
        "owner_alert_settings",
        "participation_settings",
        "pending_actions",
        "pinned_work_items",
        "planning_spaces",
        "quota_account_names",
        "quota_accounts",
        "quota_alerts",
        "quota_samples",
        "quota_settings",
        "registered_checks",
        "session_events",
        "sessions",
        "triage_marks",
        "usage_context_parts",
        "usage_requests",
        "usage_run_call_holds",
        "usage_run_calls",
        "usage_run_states",
        "usage_runs",
        "usage_segments",
        "usage_skill_listing_shares",
        "usage_skill_windows",
        "usage_yields",
        "watch_runner",
        "work_item_baselines",
        "work_item_check_receipts",
        "work_item_comments",
        "work_item_commits",
        "work_item_confirmations",
        "work_item_deferrals",
        "work_item_description_versions",
        "work_item_estimates",
        "work_item_events",
        "work_item_images",
        "work_item_links",
        "work_item_projects",
        "work_item_refs",
        "work_item_return_outcomes",
        "work_item_subscriptions",
        "work_item_waiting_notices",
        "work_item_watches",
        "work_items",
        "workflow_states",
        "workflow_transitions",
        "workflows",
    }
)


def empty(conn: sqlite3.Connection) -> bool:
    return conn.execute("SELECT 1 FROM sqlite_master LIMIT 1").fetchone() is None


def needs_subscriptions(conn: sqlite3.Connection) -> bool:
    """Only a full open can add the table missed by an earlier build."""

    return (
        conn.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='work_item_subscriptions'"
        ).fetchone()
        is None
    )


def matches(conn: sqlite3.Connection, *, before_interactions: bool = False) -> bool:
    return problem(conn, before_interactions=before_interactions) is None


THREAD_MARKS = frozenset({"resolved_at", "resolved_by", "resolution", "resolved_call_id"})


def thread_columns(conn: sqlite3.Connection) -> set[str]:
    return {row[1] for row in conn.execute("PRAGMA table_info(work_item_comments)")} & THREAD_MARKS


def problem(
    conn: sqlite3.Connection,
    *,
    before_interactions: bool = False,
    legacy_threads: bool = False,
    lacks: frozenset[str] = frozenset(),
) -> str | None:
    """Describe a declaration the current build cannot safely use or complete. A migration's
    source names in `lacks` the tables its schema did not have yet."""

    import _sqlite3

    tables = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if not tables:
        return "empty database" if empty(conn) else "missing planning tables"
    # These histories predate the interaction preview. Once the store is stamped,
    # CREATE IF NOT EXISTS would hide a loss and a backup would preserve the loss.
    missing = HISTORY - tables - lacks
    if before_interactions:
        # The hook may meet a 3.2 store before its first full open adds subscriptions.
        # Hooks and read-only opens must still wait for that upgrade.
        missing = missing - {"work_item_subscriptions"}
    if "platform_ui_prefs" not in tables and not (before_interactions and "hub_ui_prefs" in tables):
        missing = missing | {"platform_ui_prefs"}
    if missing:
        return "missing " + ", ".join(sorted(missing))
    if not legacy_threads and thread_columns(conn):
        return "unexpected discussion columns"
    if "work_item_requests" not in tables:
        if not before_interactions or not _before_interactions(conn):
            return "missing work_item_requests"
    elif "work_item_request_answers" not in tables:
        return "missing work_item_request_answers"
    try:
        # A SELECT succeeds even if the minute upsert would have no conflict target.
        columns = list(conn.execute("PRAGMA table_info(analytics_tunnel_reads)"))
        if [(row[1], row[2], row[3], row[5]) for row in columns] != [
            ("minute", "INTEGER", 1, 1),
            ("count", "INTEGER", 1, 0),
        ]:
            return "incompatible analytics_tunnel_reads"
        conn.execute("SELECT outcome_key, outcome_values FROM work_item_watches LIMIT 0")
        if "registered_checks" not in lacks:
            conn.execute(
                "SELECT condition, params, seen, next_check_at FROM work_item_watches LIMIT 0"
            )
            conn.execute(
                "SELECT condition, params, seen, then_action, accepted_basis"
                " FROM work_item_deferrals LIMIT 0"
            )
        if "work_item_requests" in tables:
            conn.execute("SELECT option_results FROM work_item_requests LIMIT 0")
        conn.execute(
            "SELECT work_item_id, revision, fingerprint, conditions"
            " FROM work_item_check_receipts LIMIT 0"
        )
        conn.execute(
            "SELECT work_item_id, revision, description, replaced_by, replaced_at"
            " FROM work_item_description_versions LIMIT 0"
        )
    except _sqlite3.OperationalError as error:
        if "no such column" in str(error).lower():
            return "missing planning columns"
        raise
    return ownership.primary_problem(conn, allow_rename=before_interactions)


def _before_interactions(conn: sqlite3.Connection) -> bool:
    if conn.execute(
        "SELECT 1 FROM sqlite_master WHERE name='work_item_request_answers'"
    ).fetchone():
        return False
    columns = {row[1] for row in conn.execute("PRAGMA table_info(work_item_comments)")}
    if not {"id", "work_item_id", "author", "body", "created_at"} <= columns:
        return False
    if columns.intersection(
        {
            "reply_to",
            "reply_to_request",
            "checklist_item_id",
            "checklist_item_text",
            "resolved_call_id",
        }
    ):
        return False
    event = conn.execute(
        "SELECT sql FROM sqlite_master WHERE type='table' AND name='work_item_events'"
    ).fetchone()
    return bool(event and "request_created" not in event[0] and "summarized" in event[0])
