"""The world outside as a test has it: recorded answers by address, and a count of the asks.

The answers keep the shape GitHub, npm and PyPI give, cut to the fields a condition reads and
one or two it must not mistake for them; every name and number in them is made up.
"""

from __future__ import annotations

import json
import sqlite3
import unittest
from collections.abc import Mapping
from unittest import mock

from server import public_web

API = "https://api.github.com"
REPO = f"{API}/repos/octo/hello"
SHA = "0123456789abcdef0123456789abcdef01234567"
RUNS = f"{REPO}/commits/{SHA}/check-runs?filter=latest&per_page=100&page=1"
STATUSES = f"{REPO}/commits/{SHA}/status?per_page=100&page=1"
RELEASES = f"{REPO}/releases?per_page=100"
NPM = "https://registry.npmjs.org/made-up"
PYPI = "https://pypi.org/pypi/made-up/json"
PAGE = "https://example.com/item"


def reply(body: object, status: int = 200, **headers: str) -> public_web.Reply:
    """An answer: JSON for a dict or a list, a page for a text."""

    written = body if isinstance(body, str) else json.dumps(body)
    kind = "text/html; charset=utf-8" if isinstance(body, str) else "application/json"
    named = {name.replace("_", "-"): value for name, value in headers.items()}
    return public_web.Reply(status, {"content-type": kind, **named}, written.encode("utf-8"))


def run(name: str, conclusion: str | None, number: int = 1) -> dict:
    status = "in_progress" if conclusion is None else "completed"
    return {"id": number, "name": name, "status": status, "conclusion": conclusion}


def comment(login: str, at: str, kind: str = "User") -> dict:
    return {"user": {"login": login, "type": kind}, "created_at": at, "updated_at": at}


def npm(*versions: str) -> dict:
    # `latest` is what npm installs by default: often behind the newest stable version.
    return {
        "name": "made-up",
        "dist-tags": {"latest": "1.0.0"},
        "versions": {version: {} for version in versions},
    }


FILE = {"filename": "made_up.whl", "yanked": False}
YANKED = {"filename": "made_up.whl", "yanked": True}


class World:
    """What each address answers now. One not named answers 404, as a site does."""

    def __init__(self) -> None:
        self.pages: dict[str, public_web.Reply | public_web.WebError] = {}
        self.asked: list[tuple[str, dict[str, str]]] = []
        #: The connection that must have no transaction open while anything is read.
        self.conn: sqlite3.Connection | None = None

    def get(
        self,
        url: str,
        headers: Mapping[str, str] | None = None,
        *,
        limit: int = public_web.MOST_BYTES,
        timeout: float = public_web.TIMEOUT_SECONDS,
    ) -> public_web.Reply:
        assert limit > 0
        assert 0 < timeout <= 20
        assert self.conn is None or not self.conn.in_transaction, "read inside a transaction"
        self.asked.append((url, dict(headers or {})))
        found = self.pages.get(url, reply({"message": "Not Found"}, 404))
        if isinstance(found, public_web.WebError):
            raise found
        return found

    def checks(self, runs: list[dict], statuses: list[dict] | None = None) -> None:
        self.pages[RUNS] = reply({"total_count": len(runs), "check_runs": runs})
        self.pages[STATUSES] = reply({"state": "pending", "statuses": statuses or []})

    def commit(self) -> None:
        self.pages[f"{REPO}/commits/{SHA[:7]}"] = reply(SHA)
        self.pages[f"{REPO}/commits/{SHA}"] = reply(SHA)


def outside(test: unittest.TestCase) -> World:
    """A world with no `gh` on the machine, for the length of the test."""

    world = World()
    test.enterContext(mock.patch.object(public_web, "get", world.get))
    test.enterContext(mock.patch("server.planning.outside_reads.shutil.which", lambda _name: None))
    return world
