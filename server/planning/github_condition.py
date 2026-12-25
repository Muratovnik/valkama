"""The condition `github`: a commit's checks, a pull request, an issue or a release.

- **`commit`.** Both of GitHub's records of checks are read, check runs and the older commit
  statuses. GitHub adds checks as it goes, so a commit with none is not checked yet, and
  its checks are over only when two reads in a row find the same whole set, all of it done.
- **`pr` and `issue`.** Their close or merge ends every wait: one for something else then
  never comes, and says what happened instead. An answer (`answered`) is a comment, or a
  review, a person left after the condition was set; an application's is none, nor is one of
  the account `gh` is signed in to.
- **`release`.** Of releases whose tags are versions after the same prefix the version
  decides, so a later fix of an older line is not newer; of others, the date. A draft or a
  release before a version is out is none.

The names of checks and of accounts are other people's text, and untrusted.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Callable, Mapping
from datetime import datetime
from urllib import parse

from .. import utc
from . import composed, model, outside_reads, versions
from .condition_kind import (
    FAR,
    NOT_YET,
    SOON,
    TAG,
    Answer,
    Outside,
    Params,
    Usage,
    Wait,
    came,
    impossible,
    minutes,
    never,
    one_of,
    outside,
    text,
)
from .outside_reads import Reader

_REPOSITORY = re.compile(r"[A-Za-z0-9][A-Za-z0-9-]{0,38}/(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}")
_COMMIT = re.compile(r"[0-9a-f]{7,40}")
#: The longest tag a condition names or an outcome shows.
TAG_LIMIT = 100
#: What each kind of thing may be waited for, what is meant when nothing is named first.
_AWAITS = {"pr": ("merged", "closed", "answered"), "issue": ("closed", "answered")}
_EVERY = {"commit": 5, "pr": 30, "issue": 30, "release": 30}
#: The conclusions of a check run that count as passed; every other one failed.
_PASSED = frozenset({"success", "neutral", "skipped"})
#: The most names of failed checks an outcome carries, and the longest of one.
_MOST_NAMES, _NAME_LIMIT = 10, 80
_TAGGED = re.compile(r"(?P<prefix>.*?)(?P<version>v?\d+(?:\.\d+)*[0-9A-Za-z.+_-]*)", re.IGNORECASE)

#: A day written with dashes, which reads as a version before its release.
_DATED = re.compile(r"\d{4}-\d{2}")


def _parse(entry: Mapping[str, object]) -> dict[str, object]:
    repository = text(entry, "repo", 140)
    if _REPOSITORY.fullmatch(repository) is None:
        raise model.PlanningError(f"{TAG} repo is owner/name on GitHub, such as octo/hello")
    what = one_of(entry, tuple(_EVERY), "github")
    found: dict[str, object] = {
        "repo": repository,
        "what": what,
        "every": minutes(entry, _EVERY[what]),
    }
    awaited = _AWAITS.get(what)
    if awaited is None and "awaits" in entry:
        raise model.PlanningError(f"{TAG} awaits goes with pr or issue")
    if awaited is not None:
        number = entry[what]
        if isinstance(number, bool) or not isinstance(number, int) or not 0 < number < 10**9:
            raise model.PlanningError(f"{TAG} {what} is its number")
        awaits = entry.get("awaits", awaited[0])
        named = model.enum_field(awaits, frozenset(awaited), f"watch.awaits of {what}")
        return {**found, "number": number, "awaits": named}
    if what == "commit":
        commit = text(entry, "commit", 40).lower()
        if _COMMIT.fullmatch(commit) is None:
            raise model.PlanningError(f"{TAG} commit is a hash of 7 to 40 hex digits")
        return {**found, "commit": commit}
    return {**found, "tag": text(entry, "release", TAG_LIMIT)}


def _start(params: Params, reader: Reader) -> Params:
    """The commit by its whole hash, and the moment the named release came out."""

    at = f"/repos/{params['repo']}"
    if params["what"] == "commit":
        reply = reader.github(f"{at}/commits/{params['commit']}", "application/vnd.github.sha")
        whole = reply.body.decode("ascii", "replace").strip()
        if re.fullmatch(r"[0-9a-f]{40}", whole) is None:
            raise outside_reads.unread("shape", "the answer is not what it should be")
        return {**params, "commit": whole}
    if params["what"] == "release":
        tag = parse.quote(str(params["tag"]), safe="")
        release = _object(reader.github_json(f"{at}/releases/tags/{tag}"))
        return {**params, "published": str(release.get("published_at") or "")}
    if params["what"] == "issue" and "pull_request" in _thread(params, reader):
        raise impossible(f"{_target(params)} is a pull request: name it as pr")
    return params


def _object(answer: object) -> dict:
    if not isinstance(answer, dict):
        raise outside_reads.unread("shape", "the answer is not what it should be")
    return answer


def _target(params: Params) -> str:
    return f"{params['repo']}#{params['number']}"


# -- a commit ----------------------------------------------------------------------------------


def _checks(params: Params, reader: Reader) -> list[tuple[str, str, str | None]]:
    """Every check of the commit: what tells it from the others, its name and how it ended,
    None while it has not."""

    at = f"/repos/{params['repo']}/commits/{params['commit']}"
    found: list[tuple[str, str, str | None]] = []
    for run in reader.github_list(f"{at}/check-runs?filter=latest", "check_runs"):
        ended = str(run.get("conclusion")) if run.get("status") == "completed" else None
        found.append((f"run {run.get('id')}", str(run.get("name") or ""), ended))
    for status in reader.github_list(f"{at}/status", "statuses"):
        state, context = str(status.get("state")), str(status.get("context") or "")
        found.append((f"status {context}", context, None if state == "pending" else state))
    return sorted(found, key=lambda check: check[0])


def _look_commit(wait: Wait, reader: Reader) -> Answer:
    checks = _checks(wait.params, reader)
    done = sum(ended is not None for _key, _name, ended in checks)
    seen = composed.seen(
        "checks",
        f"{done} of {len(checks)} checks finished" if checks else "no checks yet",
        done=done,
        total=len(checks),
    )
    if not checks or done < len(checks):
        return Answer(NOT_YET, seen=seen)
    whole = hashlib.sha256(json.dumps(checks).encode("utf-8")).hexdigest()
    if wait.memory != whole:
        # The first read of this set: GitHub may add to it, so the next one decides.
        return Answer(NOT_YET, seen=seen, memory=whole)
    failed = [_shown(name) for _key, name, ended in checks if ended not in _PASSED]
    repository, commit = str(wait.params["repo"]), str(wait.params["commit"])
    named = f"the checks of {repository}@{commit[:7]}"
    said = f"{len(failed)} of {len(checks)} failed" if failed else "all passed"
    url = f"https://github.com/{repository}/commit/{commit}"
    listed = ", ".join(failed[:_MOST_NAMES])
    more = len(failed) - _MOST_NAMES
    return came(
        "checks",
        f"{named} finished, {said}: {url}",
        note=(listed + (f" and {more} more" if more > 0 else "")) or None,
        repository=repository,
        commit=commit,
        result="failed" if failed else "passed",
        failed=failed[:_MOST_NAMES],
        failures=len(failed),
        total=len(checks),
        url=url,
    )


def _shown(name: str) -> str:
    """A name from outside, on one line and short."""

    line = " ".join("".join(one if one.isprintable() else " " for one in name).split())
    return line if len(line) <= _NAME_LIMIT else line[: _NAME_LIMIT - 1] + "\u2026"


# -- a pull request or an issue --------------------------------------------------------------------


def _thread(params: Params, reader: Reader) -> dict:
    kind = "pulls" if params["what"] == "pr" else "issues"
    return _object(reader.github_json(f"/repos/{params['repo']}/{kind}/{params['number']}"))


def _look_thread(wait: Wait, reader: Reader) -> Answer:
    params = wait.params
    thread = _thread(params, reader)
    awaits, target, what = str(params["awaits"]), _target(params), str(params["what"])
    place = "pull" if what == "pr" else "issues"
    url = f"https://github.com/{params['repo']}/{place}/{params['number']}"
    if awaits == "answered":
        by = _answered_by(wait, reader)
        if by is not None:
            return came(
                "github_answered", f"{target} got an answer: {url}", target=target, by=by, url=url
            )
    if thread.get("state") != "closed":
        return Answer(NOT_YET, seen=composed.seen("open", "open"))
    ended = "merged" if thread.get("merged") or thread.get("merged_at") else "closed"
    if awaits == ended or (awaits == "closed"):
        return came(
            "github_ended", f"{target} was {ended}: {url}", target=target, how=ended, url=url
        )
    without = "without an answer" if awaits == "answered" else "without being merged"
    return never(
        "github_missed",
        f"{target} was {ended} {without}: {url}",
        target=target,
        how=ended,
        awaits=awaits,
        url=url,
    )


def _answered_by(wait: Wait, reader: Reader) -> str | None:
    """Who answered since the condition was set, the first of them; None when nobody did."""

    params, since = wait.params, utc.parse(wait.since)
    at, number = f"/repos/{params['repo']}", params["number"]
    listed = f"since={parse.quote(wait.since)}"
    words = [
        (entry.get("created_at"), entry)
        for entry in reader.github_list(f"{at}/issues/{number}/comments?{listed}")
    ]
    if params["what"] == "pr":
        words += [
            (entry.get("submitted_at"), entry)
            for entry in reader.github_list(f"{at}/pulls/{number}/reviews")
        ]
    found: list[tuple[datetime, str]] = []
    for written, entry in words:
        when, person = outside_reads.moment(written), _person(entry.get("user"))
        if when is not None and when > since and person is not None:
            found.append((when, person))
    # Whose account this is matters only once somebody wrote.
    own = reader.viewer() if found else None
    return next((person for _when, person in sorted(found) if person != own), None)


def _person(user: object) -> str | None:
    """The login of a person; None for an application and for an account that is gone."""

    if not isinstance(user, dict) or user.get("type") != "User":
        return None
    login = str(user.get("login") or "")
    return None if not login or login.endswith("[bot]") else _shown(login)


# -- a release ----------------------------------------------------------------------------------


def _tagged(tag: str) -> tuple[str, versions.Version] | None:
    """The version a tag names and what stands before it (`cli/v1.2.0`), or None for a tag
    of another kind, a day among them."""

    found = None if _DATED.search(tag) else _TAGGED.fullmatch(tag)
    version = None if found is None else versions.read(found["version"])
    return None if found is None or version is None else (found["prefix"], version)


def _look_release(wait: Wait, reader: Reader) -> Answer:
    repository, named = str(wait.params["repo"]), _tagged(str(wait.params["tag"]))
    page = reader.github_json(f"/repos/{repository}/releases?per_page={outside_reads.PAGE}")
    if not isinstance(page, list):
        raise outside_reads.unread("shape", "the answer is not what it should be")
    after = outside_reads.moment(wait.params["published"])
    standing: list[tuple[bool, versions.Version | None, str, str]] = []
    for release in page:
        if not isinstance(release, dict) or release.get("draft") or release.get("prerelease"):
            continue
        tag, at = str(release.get("tag_name") or ""), str(release.get("published_at") or "")
        read = _tagged(tag)
        if named is not None:
            if read is None or read[0] != named[0] or not read[1].stable:
                continue
            standing.append((read[1] > named[1], read[1], at, tag))
        else:
            when = outside_reads.moment(at)
            newer = when is not None and after is not None and when > after
            standing.append((newer, None, at, tag))
    if not standing:
        return Answer(NOT_YET, seen=composed.seen("none", "no stable release"))
    newest = max(standing, key=lambda one: (one[1] is not None, one[1] or one[2]))
    tag = _shown(newest[3])
    if not newest[0]:
        return Answer(NOT_YET, seen=composed.seen("version", tag, version=tag))
    url = f"https://github.com/{repository}/releases/tag/{parse.quote(newest[3], safe='')}"
    return came(
        "released",
        f"{repository} released {tag}: {url}",
        repository=repository,
        tag=tag,
        url=url,
    )


# -- the kind ------------------------------------------------------------------------------------

_LOOK: Mapping[str, Callable[[Wait, Reader], Answer]] = {
    "commit": _look_commit,
    "pr": _look_thread,
    "issue": _look_thread,
    "release": _look_release,
}

_THREADS = {"pr": "the pull request", "issue": "the issue"}
_ENDS = {"merged": "is merged", "closed": "is closed", "answered": "gets an answer"}


def _said(params: Params) -> composed.Text:
    repository, what = str(params["repo"]), str(params["what"])
    if what == "commit":
        commit = str(params["commit"])
        return composed.watch(
            "github_commit",
            f"when the checks of {repository}@{commit[:7]} finish",
            repository=repository,
            commit=commit,
        )
    if what == "release":
        tag = _shown(str(params["tag"]))
        return composed.watch(
            "github_release",
            f"when {repository} releases something newer than {tag}",
            repository=repository,
            tag=tag,
        )
    target, awaits = _target(params), str(params["awaits"])
    return composed.watch(
        "github_thread",
        f"when {_THREADS[what]} {target} {_ENDS[awaits]}",
        target=target,
        what=what,
        awaits=awaits,
    )


KIND = outside(
    "github",
    frozenset({"repo", *_EVERY, "awaits"}),
    Outside(_parse, lambda wait, reader: _LOOK[str(wait.params["what"])](wait, reader), _start),
    _said,
    # A commit's checks end within hours; when somebody merges, answers or releases is unknown.
    lambda params: SOON if params["what"] == "commit" else FAR,
    (
        Usage("`repo`, `commit`", "every check of the commit finished, passed or failed"),
        Usage(
            "`repo`, `pr`, `awaits`",
            "the pull request is `merged` (what leaving `awaits` out means), `closed` or"
            " `answered`",
        ),
        Usage(
            "`repo`, `issue`, `awaits`",
            "the issue is `closed` (what leaving `awaits` out means) or `answered`",
        ),
        Usage("`repo`, `release`", "a stable release newer than the tag in `release` is out"),
    ),
)
