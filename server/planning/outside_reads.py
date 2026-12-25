"""What the conditions of the world outside read, and how a read that failed says why.

One `Reader` serves one pass of the checker or one call that sets a condition. It asks each
address once, whatever number of conditions wait on it, and takes no connection to the
store: nothing here runs inside a transaction.

GitHub is read through `gh api` where `gh` is installed and signed in, and without an
account otherwise, which reads public repositories at 60 requests an hour in place of 5000.
`gh` keeps its token to itself: this module never asks for one, and nothing `gh` writes
beside the answer is repeated anywhere.

A read that did not come through is an `UnreadError`, which carries the answer the kind's
read gives then (`Answer.UNREAD`): no module of a kind takes it for "not yet".
"""

from __future__ import annotations

import json
import shutil
import subprocess
from collections.abc import Callable, Mapping
from datetime import UTC, datetime, timedelta

from .. import processes, public_web
from . import composed, condition_kind, leases

GITHUB = "https://api.github.com"
_GITHUB_JSON = "application/vnd.github+json"
_API_VERSION = "2022-11-28"
#: What `gh api` exits with when no account is signed in.
_GH_NO_ACCOUNT = 4
#: How many entries a page of GitHub's lists holds, and the most pages read of one.
PAGE = 100
_MOST_PAGES = 10
#: The most bytes of an answer of GitHub or a package registry.
_MOST_BYTES = 32 * 1024 * 1024
#: How long GitHub is left alone when it names a limit and no moment.
_LIMIT_PAUSE = timedelta(hours=1)
#: The statuses that say the thing is not there, or not open to us.
GONE = frozenset({401, 404, 410})
#: What GitHub answers for a commit it does not have.
_NO_COMMIT = 422


class UnreadError(Exception):
    """A read that did not come through, as the answer it stands for."""

    def __init__(self, answer: condition_kind.Answer) -> None:
        super().__init__("" if answer.error is None else answer.error.text)
        self.answer = answer


def unread(key: str, text: str, *, gone: bool = False, **values: object) -> UnreadError:
    said = composed.check_error(key, text, **values)
    return UnreadError(condition_kind.Answer(condition_kind.UNREAD, error=said, gone=gone))


def status_error(status: int, *, gone: bool | None = None) -> UnreadError:
    """An answer of a status no condition is read from."""

    is_gone = status in GONE if gone is None else gone
    return unread("status", f"it answered {status}", gone=is_gone, status=status)


def _limited(headers: Mapping[str, str]) -> UnreadError:
    """GitHub's limit on requests, with the moment it said it ends."""

    now = leases.utc_now()
    until = now + _LIMIT_PAUSE
    reset, after = headers.get("x-ratelimit-reset", ""), headers.get("retry-after", "")
    if after.isdigit():
        until = now + timedelta(seconds=min(int(after), 86_400))
    elif reset.isdigit():
        until = min(datetime.fromtimestamp(int(reset[:12]), UTC), now + timedelta(days=1))
    said = composed.check_error("limited", "GitHub's limit on requests was reached")
    return UnreadError(
        condition_kind.Answer(condition_kind.UNREAD, error=said, retry_at=max(until, now))
    )


_WORDS = {
    "timeout": "it did not answer in time",
    "network": "it could not be reached",
    "redirects": "it redirects without end",
    "large": "the answer is too large to read",
    "address": "the address cannot be read",
}


def web_error(error: public_web.WebError) -> UnreadError:
    if error.key == "private":
        text = f"{error.detail} is not a public address"
        return unread("private", text, host=str(error.detail))
    return unread(error.key, _WORDS[error.key])


class Reader:
    """The reads of one pass (see the module). `timeout` is the most one request takes."""

    def __init__(self, *, timeout: float = public_web.TIMEOUT_SECONDS) -> None:
        self._timeout = timeout
        self._kept: dict[tuple[str, str], public_web.Reply | UnreadError] = {}
        #: Where `gh` is, None once it is known to be of no use: absent, or signed out.
        self._gh: str | None = shutil.which("gh")
        #: GitHub's limit once it was met: the rest of the pass asks GitHub nothing.
        self._limit: UnreadError | None = None

    def _once(
        self, address: str, accept: str, read: Callable[[], public_web.Reply]
    ) -> public_web.Reply:
        found = self._kept.get((address, accept))
        if found is None:
            try:
                found = read()
            except UnreadError as error:
                found = error
            self._kept[address, accept] = found
        if isinstance(found, UnreadError):
            raise found
        return found

    # -- a public address -------------------------------------------------------------------

    def page(
        self, url: str, accept: str = "*/*", *, limit: int = public_web.MOST_BYTES
    ) -> public_web.Reply:
        """What a public address answers, whatever its status."""

        def read() -> public_web.Reply:
            try:
                return public_web.get(url, {"Accept": accept}, limit=limit, timeout=self._timeout)
            except public_web.WebError as error:
                raise web_error(error) from error

        return self._once(url, accept, read)

    def document(self, url: str, accept: str) -> object:
        """The JSON a package registry answers, or `UnreadError`."""

        return _json(self.page(url, accept, limit=_MOST_BYTES))

    # -- GitHub --------------------------------------------------------------------------------

    def github(self, path: str, accept: str = _GITHUB_JSON) -> public_web.Reply:
        """What GitHub's API answers with status 200 for `path`, or `UnreadError`."""

        reply = self._once(f"{GITHUB}{path}", accept, lambda: self._github(path, accept))
        if reply.status != 200:
            raise status_error(
                reply.status, gone=reply.status in GONE or reply.status == _NO_COMMIT
            )
        return reply

    def github_json(self, path: str) -> object:
        return _json(self.github(path))

    def github_list(self, path: str, under: str | None = None) -> list[dict]:
        """Every entry of one of GitHub's lists, page by page; `under` names the field of an
        answer that holds the list. One of more pages than are read is not read at all: what
        is missing could be the entry that matters."""

        joined = "&" if "?" in path else "?"
        found: list[dict] = []
        for page in range(1, _MOST_PAGES + 1):
            answer = self.github_json(f"{path}{joined}per_page={PAGE}&page={page}")
            if under is not None:
                answer = answer.get(under) if isinstance(answer, dict) else None
            if not isinstance(answer, list):
                raise unread("shape", "the answer is not what it should be")
            found += [entry for entry in answer if isinstance(entry, dict)]
            if len(answer) < PAGE:
                return found
        raise unread("large", _WORDS["large"])

    def viewer(self) -> str | None:
        """The account `gh` is signed in to, whose own words are nobody's answer; None when
        GitHub is read without one."""

        if self._gh is None:
            return None
        try:
            account = self.github_json("/user")
        except UnreadError as error:
            if self._gh is None:
                return None
            raise error
        return str(account.get("login")) if isinstance(account, dict) else None

    def _github(self, path: str, accept: str) -> public_web.Reply:
        if self._limit is not None:
            raise self._limit
        reply = self._through_gh(path, accept)
        if reply is None:
            try:
                headers = {"Accept": accept, "X-GitHub-Api-Version": _API_VERSION}
                reply = public_web.get(
                    f"{GITHUB}{path}", headers, limit=_MOST_BYTES, timeout=self._timeout
                )
            except public_web.WebError as error:
                raise web_error(error) from error
        limited = reply.headers.get("x-ratelimit-remaining") == "0" or (
            "retry-after" in reply.headers
        )
        if reply.status in (403, 429) and (limited or reply.status == 429):
            self._limit = _limited(reply.headers)
            raise self._limit
        return reply

    def _through_gh(self, path: str, accept: str) -> public_web.Reply | None:
        """What `gh api` read, or None where it has no account that GitHub takes, and the rest
        of the pass goes without it."""

        if self._gh is None:
            return None
        try:
            done = processes.run_text(
                [
                    *(self._gh, "api", "--hostname", "github.com", "--include"),
                    *("--header", f"Accept: {accept}"),
                    *("--header", f"X-GitHub-Api-Version: {_API_VERSION}"),
                    path,
                ],
                errors="replace",
                timeout=self._timeout,
            )
        except subprocess.TimeoutExpired as error:
            # The exception holds what `gh` wrote: only that it was late is said.
            raise unread("timeout", _WORDS["timeout"]) from error
        except OSError:
            self._gh = None
            return None
        reply = _included(done.stdout)
        if done.returncode == _GH_NO_ACCOUNT or (reply is not None and reply.status == 401):
            self._gh = None
            return None
        if reply is None:
            raise unread("network", _WORDS["network"])
        return reply


def _included(output: str) -> public_web.Reply | None:
    """The answer in what `gh api --include` wrote: its status line, its headers and its
    body; None when it reached no answer."""

    head, _blank, body = output.replace("\r\n", "\n").partition("\n\n")
    first, *lines = head.split("\n")
    protocol, _space, status = first.partition(" ")
    if not protocol.startswith("HTTP/") or not status[:3].isdigit():
        return None
    named = (line.partition(":") for line in lines)
    headers = {name.strip().lower(): value.strip() for name, _colon, value in named}
    return public_web.Reply(int(status[:3]), headers, body.encode("utf-8"))


def _json(reply: public_web.Reply) -> object:
    if reply.status != 200:
        raise status_error(reply.status)
    try:
        return json.loads(reply.body)
    except (ValueError, RecursionError) as error:
        raise unread("not_json", "the answer is not JSON") from error


def moment(value: object) -> datetime | None:
    """A moment as GitHub writes one, or None."""

    if not isinstance(value, str):
        return None
    try:
        found = datetime.fromisoformat(value)
    except ValueError:
        return None
    return found if found.tzinfo is not None else None
