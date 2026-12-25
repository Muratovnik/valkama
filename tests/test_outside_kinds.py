"""What each kind of the world outside finds in a recorded answer: that it came, not yet, that
it never will, or that it could not be read.

The expectations are the plan's rules for the kinds: a commit's checks are over when two reads
in a row find one whole set of check runs and statuses; a close ends every wait on a pull
request or an issue; an answer is a person's, written after the wait began and not by whoever
waits; a version before its release is none; an address that shows robots something else was
not read. A read that fails in any way is `unread`, never one of the other three.
"""

from __future__ import annotations

import json
import subprocess
import unittest
from datetime import UTC, datetime
from typing import Any
from unittest import mock

from server import processes, public_web
from server.planning import condition_checks, conditions, outside_reads, versions
from server.planning.condition_kind import Answer, Wait, WatchRefusedError
from server.planning.model import PlanningError
from tests.outside_fixtures import (
    API,
    FILE,
    NPM,
    PAGE,
    PYPI,
    RELEASES,
    REPO,
    SHA,
    STATUSES,
    YANKED,
    comment,
    npm,
    outside,
    reply,
    run,
)

SINCE = "2026-11-17T09:30:00Z"
BEFORE, AFTER = "2026-11-17T09:00:00Z", "2026-11-18T10:00:00Z"
CAME, NOT_YET, NEVER, UNREAD = "came", "not_yet", "never", "unread"


class Kinds(unittest.TestCase):
    def setUp(self) -> None:
        self.world = outside(self)

    def params(self, on: str, **entry: object) -> dict[str, object]:
        kind = conditions.KINDS[on]
        assert kind.outside is not None
        return kind.outside.parse(entry)

    def look(self, on: str, memory: object = None, **entry: object) -> Answer:
        wait = Wait(self.params(on, **entry), SINCE, memory)
        return condition_checks.look(conditions.KINDS[on], wait, outside_reads.Reader())

    def refused(self, on: str, **entry: object) -> str:
        with self.assertRaises(PlanningError) as caught:
            self.params(on, **entry)
        return str(caught.exception)

    def outcome(self, answer: Answer) -> dict[str, object]:
        assert answer.outcome is not None
        return dict(answer.outcome.values)

    def error(self, answer: Answer) -> str:
        self.assertEqual(UNREAD, answer.found)
        assert answer.error is not None
        return answer.error.key

    def seen(self, answer: Answer) -> str:
        self.assertEqual(NOT_YET, answer.found)
        assert answer.seen is not None
        return answer.seen.text


class CommitTests(Kinds):
    def checks(self, memory: object = None) -> Answer:
        return self.look("github", memory, repo="octo/hello", commit=SHA)

    def test_nothing_reported_and_something_running_are_not_yet(self) -> None:
        self.world.checks([])
        self.assertEqual("no checks yet", self.seen(self.checks()))
        self.world.checks([run("lint", "success"), run("build", None, 2)])
        found = self.checks()
        self.assertEqual("1 of 2 checks finished", self.seen(found))
        self.assertIsNone(found.memory)
        # The older record of checks counts as well: every run ended, a status has not.
        self.world.checks([run("lint", "success")], [{"context": "ci/old", "state": "pending"}])
        self.assertEqual("1 of 2 checks finished", self.seen(self.checks()))

    def test_it_is_over_only_once_two_reads_in_a_row_find_the_same_whole_set(self) -> None:
        self.world.checks([run("lint", "success")])
        first = self.checks()
        self.assertEqual("1 of 1 checks finished", self.seen(first))
        # A workflow that starts after another reports its own check later.
        self.world.checks([run("lint", "success"), run("deploy", "success", 2)])
        second = self.checks(first.memory)
        self.assertEqual("2 of 2 checks finished", self.seen(second))
        third = self.checks(second.memory)
        self.assertEqual((CAME, "passed"), (third.found, self.outcome(third)["result"]))
        self.assertIsNone(third.note)
        # One run again starts the count anew, though the number of checks is the same.
        self.world.checks([run("lint", "success"), run("deploy", "failure", 3)])
        self.assertEqual(NOT_YET, self.checks(second.memory).found)

    def test_a_conclusion_that_is_no_pass_fails_and_is_named(self) -> None:
        for passed in ("success", "neutral", "skipped"):
            self.world.checks([run("one", passed)], [{"context": "old", "state": "success"}])
            self.assertEqual("passed", self.outcome(self.checks(self.checks().memory))["result"])
        for failed in ("failure", "cancelled", "timed_out", "action_required", "stale"):
            self.world.checks([run("lint", "success"), run("build", failed, 2)])
            answer = self.checks(self.checks().memory)
            found = self.outcome(answer)
            with self.subTest(conclusion=failed):
                self.assertEqual(
                    ("failed", ["build"], 1, 2),
                    tuple(found[name] for name in ("result", "failed", "failures", "total")),
                )
                self.assertEqual("build", answer.note)
        self.world.checks([], [{"context": "ci/old", "state": "error"}])
        self.assertEqual(["ci/old"], self.outcome(self.checks(self.checks().memory))["failed"])

    def test_a_list_of_more_than_one_page_is_read_whole(self) -> None:
        runs = [run(f"job {number}", "success", number) for number in range(100)]
        self.world.checks(runs)
        second = self.world.pages[STATUSES]
        self.assertIsInstance(second, public_web.Reply)
        next_page = f"{REPO}/commits/{SHA}/check-runs?filter=latest&per_page=100&page=2"
        self.world.pages[next_page] = reply({"check_runs": [run("last", None, 100)]})
        self.assertEqual("100 of 101 checks finished", self.seen(self.checks()))

    def test_a_status_list_that_was_not_read_leaves_the_whole_unread(self) -> None:
        self.world.checks([run("lint", "success")])
        self.world.pages[STATUSES] = reply("", 502)
        self.assertEqual("status", self.error(self.checks()))

    def test_a_hash_is_the_only_name_of_a_commit(self) -> None:
        for commit in ("main", "0123", "g" * 40, SHA + "0"):
            self.assertIn("commit", self.refused("github", repo="octo/hello", commit=commit))


class ThreadTests(Kinds):
    def thread(self, what: str = "pr", **fields: object) -> None:
        place = "pulls" if what == "pr" else "issues"
        self.world.pages[f"{REPO}/{place}/7"] = reply({"number": 7, "state": "open", **fields})

    def written(self, comments: list[dict], reviews: list[dict] | None = None) -> None:
        since = SINCE.replace(":", "%3A")
        listed = f"{REPO}/issues/7/comments?since={since}&per_page=100&page=1"
        self.world.pages[listed] = reply(comments)
        self.world.pages[f"{REPO}/pulls/7/reviews?per_page=100&page=1"] = reply(reviews or [])

    def pr(self, **more: object) -> Answer:
        return self.look("github", repo="octo/hello", pr=7, **more)

    def issue(self, **more: object) -> Answer:
        return self.look("github", repo="octo/hello", issue=7, **more)

    def test_an_open_one_is_not_yet_and_its_end_brings_what_was_waited_for(self) -> None:
        self.thread()
        self.assertEqual("open", self.seen(self.pr()))
        self.thread(state="closed", merged=True)
        self.assertEqual((CAME, "merged"), (self.pr().found, self.outcome(self.pr())["how"]))
        self.assertEqual("merged", self.outcome(self.pr(awaits="closed"))["how"])
        self.thread("issue", state="closed")
        self.assertEqual((CAME, "closed"), (self.issue().found, self.outcome(self.issue())["how"]))

    def test_another_end_says_the_awaited_one_will_never_come(self) -> None:
        self.thread(state="closed", merged=False)
        self.assertEqual(NEVER, self.pr().found)
        self.written([], [])
        for what, answer in (("closed", self.pr(awaits="answered")), ("closed", self.pr())):
            self.assertEqual((NEVER, what), (answer.found, self.outcome(answer)["how"]))
        self.thread("issue", state="closed")
        self.assertEqual(NEVER, self.issue(awaits="answered").found)

    def test_an_answer_is_a_persons_word_after_the_wait_began(self) -> None:
        self.thread()
        for comments, reviews in (
            ([comment("ann", BEFORE)], []),
            ([comment("ci-robot", AFTER, "Bot")], []),
            ([comment("helper[bot]", AFTER)], []),
            ([{"user": None, "created_at": AFTER}], []),
            ([], [{"user": {"login": "ann", "type": "User"}, "state": "PENDING"}]),
        ):
            with self.subTest(comments=comments, reviews=reviews):
                self.written(comments, reviews)
                self.assertEqual("open", self.seen(self.pr(awaits="answered")))
        self.written([comment("ci-robot", AFTER, "Bot"), comment("ann", AFTER)])
        self.assertEqual("ann", self.outcome(self.pr(awaits="answered"))["by"])
        review = {"user": {"login": "bob", "type": "User"}, "submitted_at": AFTER}
        self.written([], [review])
        self.assertEqual("bob", self.outcome(self.pr(awaits="answered"))["by"])

    def test_an_answer_that_came_with_the_close_is_an_answer(self) -> None:
        self.thread("issue", state="closed")
        self.written([comment("ann", AFTER)])
        self.assertEqual(CAME, self.issue(awaits="answered").found)

    def test_a_wrong_call_is_refused_by_name(self) -> None:
        for entry, said in (
            ({"repo": "octo"}, "owner/name"),
            ({"repo": "octo/.."}, "owner/name"),
            ({"repo": "octo/hello"}, "one of commit, pr, issue, release"),
            ({"repo": "octo/hello", "pr": 7, "issue": 7}, "not pr and issue"),
            ({"repo": "octo/hello", "pr": 0}, "pr is its number"),
            ({"repo": "octo/hello", "issue": 7, "awaits": "merged"}, "awaits of issue"),
            ({"repo": "octo/hello", "commit": SHA, "awaits": "closed"}, "awaits goes with"),
            ({"repo": "octo/hello", "pr": 7, "every_minutes": 4}, "from 5 to 1440"),
        ):
            with self.subTest(entry=entry):
                self.assertIn(said, self.refused("github", **entry))


class ReleaseTests(Kinds):
    def releases(self, *tags: tuple[str, str], **flags: object) -> None:
        self.world.pages[RELEASES] = reply(
            [{"tag_name": tag, "published_at": at, **flags} for tag, at in tags]
        )

    def newer_than(self, tag: str, published: str = SINCE) -> Answer:
        params = {**self.params("github", repo="octo/hello", release=tag), "published": published}
        wait = Wait(params, SINCE)
        return condition_checks.look(conditions.KINDS["github"], wait, outside_reads.Reader())

    def test_a_version_decides_and_a_later_fix_of_an_older_line_is_not_newer(self) -> None:
        self.releases(("v1.9.9", AFTER), ("v2.0.0", BEFORE))
        self.assertEqual("v2.0.0", self.seen(self.newer_than("v2.0.0")))
        self.releases(("v2.0.1", AFTER), ("v2.0.0", BEFORE))
        self.assertEqual("v2.0.1", self.outcome(self.newer_than("v2.0.0"))["tag"])

    def test_no_draft_no_release_before_its_version_and_no_other_package(self) -> None:
        for flags in ({"draft": True}, {"prerelease": True}):
            self.releases(("v3.0.0", AFTER), **flags)
            self.assertEqual("no stable release", self.seen(self.newer_than("v2.0.0")))
        # Marked as an ordinary release by mistake, and one of another package of the repository.
        self.releases(("v3.0.0-alpha", AFTER), ("cli/v9.0.0", AFTER))
        self.assertEqual(NOT_YET, self.newer_than("v2.0.0").found)
        self.assertEqual("cli/v9.0.0", self.outcome(self.newer_than("cli/v2.0.0"))["tag"])

    def test_tags_that_are_no_versions_go_by_their_date(self) -> None:
        self.releases(("nightly-b", AFTER), ("nightly-a", BEFORE))
        self.assertEqual("nightly-b", self.outcome(self.newer_than("nightly-a", BEFORE))["tag"])
        self.assertEqual(NOT_YET, self.newer_than("nightly-b", AFTER).found)
        self.releases(("2026-11-18", AFTER))
        self.assertEqual("2026-11-18", self.outcome(self.newer_than("2026-11-01", BEFORE))["tag"])


class GithubReadTests(Kinds):
    def merged(self) -> Answer:
        return self.look("github", repo="octo/hello", pr=7)

    def test_a_limit_is_waited_out_and_asked_nothing_more(self) -> None:
        moment = datetime(2026, 11, 17, 10, 0, tzinfo=UTC)
        self.enterContext(
            mock.patch("server.planning.leases.utc_now", lambda: moment.replace(minute=5))
        )
        ends = datetime(2026, 11, 17, 10, 40, tzinfo=UTC)
        headers = {"x_ratelimit_remaining": "0", "x_ratelimit_reset": str(int(ends.timestamp()))}
        self.world.pages[f"{REPO}/pulls/7"] = reply({}, 403, **headers)
        reader = outside_reads.Reader()
        wait = Wait(self.params("github", repo="octo/hello", pr=7), SINCE)
        other = Wait(self.params("github", repo="octo/hello", pr=8), SINCE)
        for one in (wait, other):
            answer = condition_checks.look(conditions.KINDS["github"], one, reader)
            self.assertEqual(("limited", ends), (self.error(answer), answer.retry_at))
        self.assertEqual(1, len(self.world.asked))

    def test_an_answer_that_failed_says_whether_the_thing_is_gone(self) -> None:
        for status, gone in ((404, True), (410, True), (401, True), (403, False), (500, False)):
            with self.subTest(status=status):
                self.world.pages[f"{REPO}/pulls/7"] = reply({}, status)
                answer = self.merged()
                self.assertEqual(("status", gone), (self.error(answer), answer.gone))

    def test_an_answer_of_another_shape_is_unread(self) -> None:
        shapes: tuple[object, ...] = ([], "<html>", {"check_runs": 3})
        for body in shapes:
            self.world.pages[f"{REPO}/pulls/7"] = reply(body)
            self.world.checks([])
            self.world.pages[
                f"{REPO}/commits/{SHA}/check-runs?filter=latest&per_page=100&page=1"
            ] = reply(body)
            for answer in (
                self.look("github", repo="octo/hello", commit=SHA),
                *(() if isinstance(body, dict) else (self.merged(),)),
            ):
                self.assertEqual(UNREAD, answer.found)

    def test_a_fault_of_our_own_is_unread(self) -> None:
        with mock.patch.object(outside_reads.Reader, "github_json", side_effect=KeyError("state")):
            self.assertEqual("broken", self.error(self.merged()))

    def test_without_gh_a_public_repository_is_read_without_an_account(self) -> None:
        self.world.pages[f"{REPO}/pulls/7"] = reply({"state": "open"})
        self.assertEqual("open", self.seen(self.merged()))
        [(url, headers)] = self.world.asked
        self.assertEqual(f"{REPO}/pulls/7", url)
        self.assertEqual({"Accept", "X-GitHub-Api-Version"}, set(headers))


class GhTests(Kinds):
    """The same reads through `gh api`, by what it writes and how it exits."""

    def gh(self, *results: tuple[int, str]) -> list[list[str]]:
        called: list[list[str]] = []
        waiting = list(results)

        def run_text(argv: list[str], **options: object) -> processes.TextResult:
            called.append(argv)
            self.assertLessEqual(float(str(options["timeout"])), 20)
            code, output = waiting.pop(0) if len(waiting) > 1 else waiting[0]
            return processes.TextResult(code, output, "token gho_secret was refused")

        self.enterContext(mock.patch.object(outside_reads.processes, "run_text", run_text))
        self.enterContext(mock.patch.object(outside_reads.shutil, "which", lambda _name: "gh"))
        return called

    def answered(self, body: str, status: str = "200 OK") -> str:
        return f"HTTP/2.0 {status}\r\nContent-Type: application/json\r\n\r\n{body}"

    def merged(self) -> Answer:
        return self.look("github", repo="octo/hello", pr=7)

    def test_the_answer_is_read_from_what_gh_includes(self) -> None:
        called = self.gh((0, self.answered('{"state": "open"}\n\nmore')), (0, "{}"))
        self.assertEqual("not_json", self.error(self.merged()))
        self.assertEqual("/repos/octo/hello/pulls/7", called[0][-1])
        called = self.gh((0, self.answered('{"state": "open"}')))
        self.assertEqual("open", self.seen(self.merged()))
        self.assertEqual([], self.world.asked)

    def test_signed_out_or_refused_it_reads_without_an_account(self) -> None:
        self.world.pages[f"{REPO}/pulls/7"] = reply({"state": "open"})
        for result in ((4, ""), (1, self.answered("{}", "401 Unauthorized"))):
            with self.subTest(result=result):
                self.gh(result)
                self.assertEqual("open", self.seen(self.merged()))

    def test_a_status_and_a_failure_of_gh_repeat_nothing_it_said(self) -> None:
        self.gh((1, self.answered("{}", "404 Not Found")))
        self.assertTrue(self.merged().gone)
        self.gh((1, ""))
        answer = self.merged()
        self.assertEqual("network", self.error(answer))
        self.assertNotIn("gho_", repr(answer))
        late = subprocess.TimeoutExpired(["gh"], 20, output=b"gho_secret")
        with mock.patch.object(outside_reads.processes, "run_text", side_effect=late):
            answer = self.merged()
        self.assertEqual("timeout", self.error(answer))
        self.assertNotIn("gho_", repr(answer))

    def test_the_word_of_whoever_waits_is_no_answer(self) -> None:
        def run_text(argv: list[str], **_options: object) -> processes.TextResult:
            path = argv[-1]
            if path == "/user":
                body = '{"login": "me", "type": "User"}'
            elif "comments" in path:
                body = json.dumps([comment(login, AFTER) for login in self.wrote])
            else:
                body = "[]" if "reviews" in path else '{"state": "open"}'
            return processes.TextResult(0, self.answered(body), "")

        self.enterContext(mock.patch.object(outside_reads.processes, "run_text", run_text))
        self.enterContext(mock.patch.object(outside_reads.shutil, "which", lambda _name: "gh"))
        self.wrote = ["me"]
        answer = self.look("github", repo="octo/hello", pr=7, awaits="answered")
        self.assertEqual(NOT_YET, answer.found)
        self.wrote = ["me", "ann"]
        answer = self.look("github", repo="octo/hello", pr=7, awaits="answered")
        self.assertEqual("ann", self.outcome(answer)["by"])


class PackageTests(Kinds):
    def npm(self, **bound: object) -> Answer:
        return self.look("package", registry="npm", name="made-up", **bound)

    def pypi(self, **bound: object) -> Answer:
        return self.look("package", registry="pypi", name="made-up", **bound)

    def test_npm_waits_for_a_stable_version_whatever_latest_names(self) -> None:
        self.world.pages[NPM] = reply(npm("26.18.0", "27.0.0-alpha.1"))
        self.assertEqual("26.18.0", self.seen(self.npm(at_least="27.0.0")))
        self.world.pages[NPM] = reply(npm("26.18.0", "27.0.0-alpha.1", "27.0.0"))
        self.assertEqual("27.0.0", self.outcome(self.npm(at_least="27"))["version"])
        self.assertEqual(NOT_YET, self.npm(newer_than="27.0.0").found)
        self.assertEqual(CAME, self.npm(newer_than="27.0.0-alpha.1").found)

    def test_pypi_leaves_out_what_was_withdrawn_and_what_comes_before_a_release(self) -> None:
        self.world.pages[PYPI] = reply(
            {"releases": {"2.0rc1": [FILE], "1.9": [FILE], "2.1": [YANKED], "2.2": []}}
        )
        self.assertEqual("1.9", self.seen(self.pypi(at_least="2.0")))
        self.world.pages[PYPI] = reply({"releases": {"2.0.post1": [FILE, YANKED]}})
        self.assertEqual("2.0.post1", self.outcome(self.pypi(newer_than="2.0"))["version"])

    def test_no_stable_version_is_not_yet_and_no_package_is_gone(self) -> None:
        self.world.pages[NPM] = reply(npm("1.0.0-beta"))
        self.assertEqual("no stable version", self.seen(self.npm(at_least="1.0.0")))
        self.assertTrue(self.pypi(at_least="1.0").gone)
        self.world.pages[NPM] = reply({"error": "of another shape"})
        self.assertEqual("shape", self.error(self.npm(at_least="1.0.0")))

    def test_a_scoped_name_is_one_part_of_the_address(self) -> None:
        self.look("package", registry="npm", name="@made/up", at_least="1.0.0")
        self.assertEqual("https://registry.npmjs.org/@made%2Fup", self.world.asked[-1][0])

    def test_a_wrong_call_is_refused_by_name(self) -> None:
        for entry, said in (
            ({"registry": "cargo", "name": "a", "at_least": "1"}, "npm, pypi"),
            ({"registry": "npm", "name": "../a", "at_least": "1"}, "no name of a package"),
            ({"registry": "npm", "name": "a"}, "one of at_least, newer_than"),
            ({"registry": "npm", "name": "a", "at_least": "next"}, "no version"),
        ):
            with self.subTest(entry=entry):
                self.assertIn(said, self.refused("package", **entry))


class VersionTests(unittest.TestCase):
    def test_the_order_of_both_grammars(self) -> None:
        for text in (
            ["0.9", "1.0.dev1", "1.0", "1.0.post1", "1.0.1", "1.9", "1.10", "2", "1!0.1"],
            ["1.0a1", "1.0.0", "v1.0.1+build.5", "1.2.0"],
        ):
            read = [found for one in text if (found := versions.read(one)) is not None]
            self.assertEqual(len(text), len(read))
            self.assertEqual(sorted(read), read)
        self.assertEqual(versions.read("1"), versions.read("v1.0.0"))
        npm_pre, after = versions.read("1.0.0-1", npm=True), versions.read("1.0-1")
        assert npm_pre is not None
        assert after is not None
        self.assertEqual((False, True), (npm_pre.stable, after.stable))

    def test_a_text_that_is_neither_is_no_version(self) -> None:
        for text in ("", "latest", "1.x", "1.0 or so", "1..2", "-1", "1.0~1"):
            self.assertIsNone(versions.read(text), text)


class PageTests(Kinds):
    def page(self, body: object, status: int = 200, **headers: str) -> None:
        self.world.pages[PAGE] = reply(body, status, **headers)

    def http(self, **entry: object) -> Answer:
        return self.look("http", url=PAGE, **entry)

    def test_a_page_not_there_yet_comes_when_it_answers(self) -> None:
        for status in (404, 410):
            self.page("", status)
            self.assertEqual(f"no page yet ({status})", self.seen(self.http()))
        self.page("<title>A thing</title>")
        answer = self.http(exists=True)
        self.assertEqual((CAME, "A thing"), (answer.found, self.outcome(answer)["value"]))
        for status in (401, 403, 429, 500, 204):
            self.page("", status)
            answer = self.http()
            self.assertEqual(("status", False), (self.error(answer), answer.gone))

    def test_the_text_between_the_tags_is_what_is_searched(self) -> None:
        self.page(
            "<html><head><title>Shop</title><script>var s = 'In stock'</script></head>"
            "<body><p>Out of&nbsp;stock</p><style>.In-stock{}</style></body></html>"
        )
        answer = self.http(contains="In stock")
        self.assertEqual("the page answers: Shop", self.seen(answer))
        self.assertEqual("200 \u00b7 Shop \u00b7 Out of stock", answer.preview)
        self.page("<html><p>In\n  stock <b>now</b></p></html>")
        self.assertEqual(CAME, self.http(contains="In stock now").found)

    def test_a_page_for_robots_is_unread_whatever_its_status(self) -> None:
        robots: tuple[tuple[str, dict[str, Any]], ...] = (
            ("<html><title>Just a moment...</title>", {}),
            ("<html><title>Вы не робот?</title>", {}),
            ("<html><script>window._cf_chl_opt={}</script>", {}),
            ("<html>", {"cf_mitigated": "challenge"}),
        )
        for body, headers in robots:
            self.page(body, **headers)
            for entry in ({}, {"contains": "thing"}):
                with self.subTest(body=body, entry=entry):
                    self.assertEqual("robot", self.error(self.http(**entry)))

    def test_a_field_is_named_by_a_pointer_and_compared_as_what_it_is(self) -> None:
        self.page({"info": {"a/b": [{"v": "2.10.0"}], "stars": 3.25, "on": False, "none": None}})
        version, stars = "/info/a~1b/0/v", "/info/stars"
        for entry, came in (
            ({"field": version, "at_least": "2.9"}, True),
            ({"field": version, "at_least": "2.11"}, False),
            ({"field": stars, "at_least": 3.5}, False),
            ({"field": stars, "at_least": "3.2"}, True),
            ({"field": "/info/on", "equals": False}, True),
            ({"field": "/info/on", "equals": True}, False),
            ({"field": version, "equals": "2.10.0"}, True),
            ({"field": version, "contains": "10"}, True),
        ):
            with self.subTest(entry=entry):
                self.assertEqual(CAME if came else NOT_YET, self.http(**entry).found)
        for field in ("/info/none/x", "/info/a~1b/1", "/info/a~1b/-", "/absent"):
            self.assertEqual("no_field", self.error(self.http(field=field, equals="x")))
        self.assertEqual("no_version", self.error(self.http(field="/info/on", at_least=1)))
        self.page("<html>")
        self.assertEqual("not_json", self.error(self.http(field="/a", equals="x")))

    def test_a_change_is_from_the_value_as_it_was_set(self) -> None:
        self.page({"state": "draft"})
        kind = conditions.KINDS["http"]
        assert kind.outside is not None
        params = kind.outside.start(
            self.params("http", url=PAGE, field="/state", changed=True), outside_reads.Reader()
        )
        self.assertEqual("draft", params["value"])

        def now() -> Answer:
            return condition_checks.look(kind, Wait(params, SINCE), outside_reads.Reader())

        self.assertEqual("draft", self.seen(now()))
        self.page({"state": "published"})
        self.assertEqual("published", self.outcome(now())["value"])

    def test_a_page_that_went_is_gone_for_every_test_but_exists(self) -> None:
        for status in (401, 404, 410):
            self.page("", status)
            self.assertTrue(self.http(contains="x").gone)
        self.page("", 403)
        self.assertFalse(self.http(contains="x").gone)

    def test_what_the_network_said_is_said_in_words(self) -> None:
        for key in ("timeout", "network", "redirects", "large"):
            self.world.pages[PAGE] = public_web.WebError(key)
            self.assertEqual(key, self.error(self.http()))
        self.world.pages[PAGE] = public_web.WebError("private", "inner.example")
        answer = self.http()
        self.assertEqual("private", self.error(answer))
        assert answer.error is not None
        self.assertEqual("inner.example is not a public address", answer.error.text)

    def test_a_wrong_call_is_refused_by_name(self) -> None:
        for entry, said in (
            ({"url": "http://example.com/"}, "only https"),
            ({"url": "https://me:key@example.com/"}, "credentials"),
            ({"url": PAGE, "contains": "a", "equals": "b"}, "one of exists"),
            ({"url": PAGE, "exists": False}, "exists is true"),
            ({"url": PAGE, "changed": True}, "goes with field"),
            ({"url": PAGE, "field": "a", "equals": "b"}, "JSON Pointer"),
            ({"url": PAGE, "field": "/a"}, "compare the field"),
            ({"url": PAGE, "at_least": "soon"}, "no number"),
            ({"url": PAGE, "contains": " "}, "watch.contains is required"),
        ):
            with self.subTest(entry=entry):
                self.assertIn(said, self.refused("http", **entry))


class StartTests(Kinds):
    """What a condition is measured from is read as it is set."""

    def start(self, **entry: object) -> dict[str, object]:
        kind = conditions.KINDS["github"]
        assert kind.outside is not None
        return dict(kind.outside.start(self.params("github", **entry), outside_reads.Reader()))

    def test_a_commit_is_kept_by_its_whole_hash(self) -> None:
        self.world.commit()
        self.assertEqual(SHA, self.start(repo="octo/hello", commit=SHA[:7])["commit"])
        self.assertEqual("application/vnd.github.sha", self.world.asked[0][1]["Accept"])

    def test_a_commit_nobody_has_and_a_release_nobody_made_are_gone(self) -> None:
        self.world.pages[f"{REPO}/commits/{SHA}"] = reply({"message": "No commit found"}, 422)
        for entry in ({"commit": SHA}, {"release": "v9"}):
            with self.assertRaises(outside_reads.UnreadError) as caught:
                self.start(repo="octo/hello", **entry)
            self.assertTrue(caught.exception.answer.gone)

    def test_a_pull_request_named_as_an_issue_is_refused(self) -> None:
        self.world.pages[f"{API}/repos/octo/hello/issues/7"] = reply({"pull_request": {}})
        with self.assertRaises(WatchRefusedError) as caught:
            self.start(repo="octo/hello", issue=7)
        self.assertIn("name it as pr", str(caught.exception))


if __name__ == "__main__":
    unittest.main()
