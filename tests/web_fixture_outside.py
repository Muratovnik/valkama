"""Cards that wait for the world outside, for the web's strict schemas to read: one watched by
every kind Valkama checks over the network, some still waiting and some ended each way it can
end, one put off until such a condition or a day, the question about one whose condition came,
and the question about a goal an agent puts off so.

The world is recorded answers (`outside_fixtures.World`) and the checks are the background
pass itself, made at moments written here.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Callable, Mapping
from datetime import datetime, timedelta
from unittest import mock
from urllib.parse import urlencode

from server import public_web, store
from server.planning import calls, condition_checks, conditions, leases, service
from tests.outside_fixtures import NPM, PAGE, RELEASES, REPO, SHA, World, comment, npm, reply, run

SPACE = "MAIN"
SETTER = calls.Identity(
    state=calls.CONFIRMED,
    source=calls.CLAUDE_HOOK,
    session_id="6f1c2a8e-0000-4000-8000-0000000000f8",
    client="claude",
)
#: A commit whose checks go on for the whole of it.
RUNNING = SHA[::-1]
#: Each watch of the card by what it waits for: what comes, what never will, and what stays.
WATCHES = (
    {"on": "github", "repo": "octo/hello", "commit": SHA},
    {"on": "github", "repo": "octo/hello", "commit": RUNNING},
    {"on": "github", "repo": "octo/hello", "pr": 7, "action": "to_triage"},
    {"on": "github", "repo": "octo/hello", "issue": 8, "awaits": "answered"},
    {"on": "github", "repo": "octo/hello", "release": "v1.0.0"},
    {"on": "package", "registry": "npm", "name": "made-up", "newer_than": "26.18.0"},
    {"on": "http", "url": PAGE, "field": "/state", "equals": "ready", "expires_days": 30},
    {"on": "http", "url": f"{PAGE}/page", "contains": "In stock", "expires_days": 30},
    {"on": "http", "url": f"{PAGE}/gone", "contains": "In stock", "expires_days": 30},
)
WAITS = {
    "until": "2099-01-01",
    "reason": "Waits for the vendor's release.",
    "when": {"on": "package", "registry": "npm", "name": "made-up", "at_least": "27.0.0"},
}


class _World(World):
    """The comments of the issue are asked from the moment the watch was set, which the run's
    clock gives, so they answer whatever that moment is."""

    def __init__(self, now: datetime) -> None:
        super().__init__()
        self.now = now
        self.answered = False
        self.commit()
        self.checks([run("build", None)])
        going = f"{REPO}/commits/{RUNNING}"
        self.pages[going] = reply(RUNNING)
        runs = [run("build", None), run("types", "success", 2)]
        self.pages[f"{going}/check-runs?filter=latest&per_page=100&page=1"] = reply(
            {"total_count": 2, "check_runs": runs}
        )
        self.pages[f"{going}/status?per_page=100&page=1"] = reply(
            {"state": "pending", "statuses": []}
        )
        self.pages[f"{REPO}/pulls/7"] = reply({"state": "open"})
        self.pages[f"{REPO}/issues/8"] = reply({"state": "open"})
        self.pages[RELEASES] = _releases("v1.0.0")
        self.pages[f"{REPO}/releases/tags/v1.0.0"] = reply(
            {"tag_name": "v1.0.0", "published_at": "2026-01-01T00:00:00Z"}
        )
        self.pages[NPM] = reply(npm("26.18.0"))
        self.pages[PAGE] = reply({"state": "building"})
        self.pages[f"{PAGE}/page"] = reply("<html><title>Shop</title><p>Out of stock</p></html>")
        self.pages[f"{PAGE}/gone"] = reply("<html><title>Old shop</title></html>")

    def get(
        self,
        url: str,
        headers: Mapping[str, str] | None = None,
        *,
        limit: int = public_web.MOST_BYTES,
        timeout: float = public_web.TIMEOUT_SECONDS,
    ) -> public_web.Reply:
        if url.startswith(f"{REPO}/issues/8/comments"):
            at = (self.now + timedelta(minutes=1)).isoformat()
            return reply([comment("ann", at)] if self.answered else [])
        return super().get(url, headers, limit=limit, timeout=timeout)


def _releases(tag: str) -> public_web.Reply:
    return reply([{"tag_name": tag, "draft": False, "prerelease": False}])


def outside_reads_of(http: Callable[..., dict], tool: Callable[..., dict], scope: str) -> dict:
    """The answers by the name of their file; `scope` is what a module's read is asked with."""

    now = leases.utc_now()
    world = _World(now)
    with (
        mock.patch.object(public_web, "get", world.get),
        mock.patch("server.planning.outside_reads.shutil.which", lambda _name: None),
    ):
        return _answers(http, tool, scope, world, now)


def _answers(
    http: Callable[..., dict],
    tool: Callable[..., dict],
    scope: str,
    world: _World,
    now: datetime,
) -> dict:
    def made(title: str, **fields: object) -> str:
        return str(tool("create_work_item", space=SPACE, title=title, **fields)["reference"])

    def read(kind: str, **asked: str) -> dict:
        return http(f"/api/modules/planning/{kind}?{scope}&{urlencode(asked)}")

    watched, put_off = (
        made("Card that watches the world"),
        made("Card put off until a release", acceptance="assignment"),
    )
    goal = made("Goal with work put off", kind="goal", acceptance="assignment")
    asked = made("Card whose release came", parent=goal)
    held = made("Goal put off until a release", kind="goal", acceptance="assignment")
    conn = store.connect()
    try:
        with calls.bind(SETTER, "apply_work_item_changes"):
            for entry in WATCHES:
                with conditions.ahead(condition_checks.look_ahead(conn, {"watch": entry})):
                    service.set_watch(conn, watched, entry)
                conn.commit()
        tool("apply_work_item_changes", id=asked, defer={**WAITS, "then": "ask"})
        waits = tool("apply_work_item_changes", id=held, defer=WAITS)
        _come(conn, world, now)
        world.pages[NPM] = reply(npm("26.19.0"))
        tool("apply_work_item_changes", id=put_off, defer=WAITS)
        world.pages[NPM] = public_web.WebError("network", "OSError")
        _pass(conn, now + timedelta(days=2))
        (came,) = conn.execute(
            "SELECT request_id FROM work_item_requests WHERE prompt_key = 'put_off_when_came'"
        ).fetchone()
    finally:
        conn.close()
    return {
        "card-watched-outside": read("work-item", reference=watched),
        "card-deferred-when": read("work-item", reference=put_off),
        "request-put-off-when-asked": read("request", id=str(waits["waits_for_owner"]["question"])),
        "request-put-off-when-came": read("request", id=str(came)),
    }


def _come(conn: sqlite3.Connection, world: _World, now: datetime) -> None:
    """What is waited for comes, never will, or can no longer be read, over the next day."""

    world.checks([run("build", "success"), run("types", "failure", 2)])
    world.pages[f"{REPO}/pulls/7"] = reply({"state": "closed", "merged": False})
    world.answered = True
    world.pages[RELEASES] = _releases("v1.1.0")
    world.pages[NPM] = reply(npm("26.18.0", "27.0.0"))
    world.pages[f"{PAGE}/page"] = public_web.WebError("private", "site.example")
    world.pages[f"{PAGE}/gone"] = reply("", 410)
    for hours in (1, 2, 8):
        _pass(conn, now + timedelta(hours=hours))


def _pass(conn: sqlite3.Connection, at: datetime) -> None:
    with mock.patch.object(leases, "utc_now", lambda: at):
        condition_checks.run_pass(conn)
