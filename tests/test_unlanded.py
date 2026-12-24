"""The closed items whose code is not on the main branch, and the open ones whose code is,
over real repositories.

Every commit is made, carried, squashed and pruned by git, as the release check's cases
are (`test_released`), since each case is a claim about what git keeps. Whether an item
belongs on the list follows from how its commit was brought to `main` in the test, or was
not, never from what the read computes.
"""

from __future__ import annotations

import contextlib
import os
import sqlite3
import threading
from typing import Any
from unittest import mock

from server import git_commits, housekeeping, landed, landed_known, processes, store
from server.planning import api, commits, landings, model, service, unlanded
from server.projects import project_registry
from tests.test_released import PROJECT, SPACE, ReleasedTestCase

LIST = "/api/planning/commits/unlanded"
NONE_OPEN = {"total": 0, "items": []}


class UnlandedCase(ReleasedTestCase):
    def closed(
        self,
        title: str,
        *attached: str | tuple[str | None, str, str],
        hours: int = 25,
        state: str = "completed",
    ) -> str:
        """An item with these commits that came to its state so many hours ago."""

        reference = self.item(title, *attached)
        if state == "completed":
            self.close_item(reference)
        else:
            service.transition_work_item(self.conn, reference, state, force=True)
        self.conn.execute(
            "UPDATE work_item_events SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?)"
            " WHERE work_item_id = (SELECT work_item_id FROM work_items WHERE title = ?)",
            (f"-{hours} hours", title),
        )
        self.conn.commit()
        return reference

    def listed(self, **query: str) -> dict:
        found = api.handle_get(self.conn, LIST, {name: [value] for name, value in query.items()})
        assert found is not None
        self.assertEqual(200, found[0])
        return found[1]

    def names(self, **query: str) -> list[str]:
        return [item["reference"] for item in self.listed(**query)["items"]]

    def branch(self, name: str, *subjects: str, start: str = "start") -> list[str]:
        """Commits of a new branch from `start`, with `main` checked out again."""

        self.git(self.repo, "switch", "-c", name, start)
        made = [self.commit(self.repo, subject) for subject in subjects]
        self.git(self.repo, "switch", "main")
        return made


class ListTests(UnlandedCase):
    def test_an_item_whose_commit_lies_on_a_side_branch_is_named_until_it_is_merged(self) -> None:
        shipped = self.commit(self.repo, "feat: shipped")
        first, second = self.branch("feat-side", "feat: first", "feat: second")
        self.git(self.repo, "branch", "all-work", "feat-side")
        self.git(self.repo, "branch", "earlier", first)
        reference = self.closed("Side work", shipped, first, second)

        answer = self.listed()
        self.assertEqual((1, 1, []), (answer["total"], answer["recent"], answer["unchecked"]))
        [item] = answer["items"]
        self.assertEqual((reference, "Side work"), (item["reference"], item["title"]))
        self.assertEqual(
            service.get_work_item(self.conn, reference)["closed_at"], item["closed_at"]
        )
        # The commit that did land is not repeated; the branch nearest to each comes first.
        self.assertEqual(
            [
                {
                    "repository": PROJECT,
                    "display_name": item["commits"][0]["display_name"],
                    "hash": commit,
                    "subject": subject,
                    "main": "main",
                    "branches": branches,
                    "branches_total": len(branches),
                }
                for commit, subject, branches in (
                    (first, "feat: first", ["earlier", "all-work", "feat-side"]),
                    (second, "feat: second", ["all-work", "feat-side"]),
                )
            ],
            item["commits"],
        )

        self.git(self.repo, "merge", "--no-ff", "-m", "chore: merge", "feat-side")
        self.assertEqual(
            {"total": 0, "recent": 0, "unchecked": [], "items": [], "still_open": NONE_OPEN},
            self.listed(),
        )

    def test_the_same_change_under_another_hash_has_landed(self) -> None:
        picked, _integrated = self.carried("feat: carried over")
        [alone] = self.branch("squash-one", "feat: squashed alone")
        several = self.branch("squash-many", "feat: part one", "feat: part two", "feat: part three")
        for name in ("squash-one", "squash-many"):
            self.git(self.repo, "merge", "--squash", name)
            self.git(self.repo, "commit", "-m", f"feat: {name} in one commit")
        self.closed("Picked", picked)
        self.closed("Squashed alone", alone)
        # Only the first of three is attached: what was squashed is the whole branch.
        self.closed("Squashed with others", several[0])
        [left] = self.branch("feat-left", "feat: left behind")
        self.assertEqual([self.closed("Left", left)], self.names())

    def test_a_pick_onto_a_changed_file_is_told_from_another_change_of_it(self) -> None:
        # Both branches change the file `main` changes elsewhere, so its content is another
        # on each side and only the patch can say which change arrived.
        path = os.path.join(self.repo, "long.txt")

        def write(first: str, last: str, subject: str) -> str:
            with open(path, "w", encoding="utf-8", newline="\n") as handle:
                handle.write("\n".join([first, *"abcdefghij", last]) + "\n")
            self.git(self.repo, "add", "long.txt")
            self.git(self.repo, "commit", "-m", subject)
            return self.git(self.repo, "rev-parse", "HEAD")

        write("top", "end", "chore: the file")
        self.git(self.repo, "tag", "long")
        made = {}
        for name in ("arrived", "stayed"):
            self.git(self.repo, "switch", "-c", name, "long")
            made[name] = write("top", f"end {name}", f"feat: {name}")
        self.git(self.repo, "switch", "main")
        write("top moved", "end", "feat: elsewhere in the file")
        self.git(self.repo, "cherry-pick", made["arrived"])
        self.closed("Arrived", made["arrived"])
        self.assertEqual([self.closed("Stayed", made["stayed"])], self.names())

    def test_another_change_of_the_same_binary_file_has_not_landed(self) -> None:
        def binary(name: str, content: bytes) -> str:
            self.git(self.repo, "switch", "-c", name, "picture")
            return self.commit(self.repo, "feat: the picture", content)

        self.commit(self.repo, "feat: the picture", b"\0one")
        self.git(self.repo, "tag", "picture")
        arrived, stayed = binary("arrived", b"\0two"), binary("stayed", b"\0three")
        self.git(self.repo, "switch", "main")
        self.git(self.repo, "cherry-pick", "--allow-empty", arrived)
        self.closed("Arrived", arrived)
        self.assertEqual([self.closed("Stayed", stayed)], self.names())

    def test_only_work_completed_over_a_day_ago_is_named(self) -> None:
        [commit] = self.branch("feat-side", "feat: on the side")
        self.item("Open", commit)
        self.closed("Fresh", commit, hours=23)
        self.closed("Cancelled", commit, state="cancelled")
        late = self.closed("Late", commit, hours=25)
        later = self.closed("Later", commit, hours=49)
        self.assertEqual([late, later], self.names())
        answer = self.listed(limit="1")
        self.assertEqual((2, [late]), (answer["total"], [i["reference"] for i in answer["items"]]))

    def test_the_work_closed_in_the_last_thirty_days_leads_and_is_counted_apart(self) -> None:
        [commit] = self.branch("feat-side", "feat: on the side")
        older = self.closed("Thirty days and an hour ago", commit, hours=30 * 24 + 1)
        recent = self.closed("An hour short of thirty days ago", commit, hours=30 * 24 - 1)
        answer = self.listed()
        self.assertEqual((2, 1), (answer["total"], answer["recent"]))
        self.assertEqual([recent, older], [item["reference"] for item in answer["items"]])
        # The counts are of every item, however few of them one read lists.
        answer = self.listed(limit="0")
        self.assertEqual((2, 1, []), (answer["total"], answer["recent"], answer["items"]))

    def test_a_space_and_a_project_in_it_narrow_the_list(self) -> None:
        [commit] = self.branch("feat-side", "feat: on the side")
        here = self.closed("Here", commit)
        service.create_planning_space(self.conn, name="Other", key="OTHER")
        self.assertEqual([here], self.names(space=SPACE))
        self.assertEqual([], self.names(space="OTHER"))
        # An item is of its commits' project, and of no other the space has.
        self.projects["beta"] = os.path.join(self.home.name, "beta")
        self.assertEqual([], self.names(space=SPACE, project="beta"))
        self.assertEqual([here], self.names(space=SPACE, project=PROJECT))
        with self.assertRaisesRegex(model.PlanningError, "name the space too"):
            self.listed(project=PROJECT)


class RewrittenTests(UnlandedCase):
    """A commit on no branch whose work reached `main` in another version, and its neighbours
    that only look so. Each is told by its author, its author time and its files."""

    AT = "2026-01-02T03:04:05+00:00"
    LATER = "2026-01-02T03:04:06+00:00"

    def written(self, name: str, text: str, *options: str, at: str = AT) -> str:
        with open(os.path.join(self.repo, name), "w", encoding="utf-8", newline="\n") as handle:
            handle.write(text)
        self.git(self.repo, "add", name)
        self.git(self.repo, "commit", "--date", at, "-m", f"feat: {name}", *options)
        return self.git(self.repo, "rev-parse", "HEAD")

    def dropped(self, name: str, text: str, *options: str, at: str = AT) -> str:
        """A commit whose branch was deleted, its object still in the repository."""

        self.git(self.repo, "switch", "-c", "short-lived", "start")
        made = self.written(name, text, *options, at=at)
        self.git(self.repo, "switch", "main")
        self.git(self.repo, "branch", "-D", "short-lived")
        return made

    def test_a_commit_a_rebase_changed_while_a_conflict_was_solved_has_landed(self) -> None:
        self.written("shared.txt", "from main\n", at=self.LATER)
        self.git(self.repo, "switch", "-c", "topic", "start")
        old = self.written("shared.txt", "from the branch\n")
        reference = self.closed("Rebased", old)
        self.assertEqual([reference], self.names())
        stopped = processes.run_text(
            ["git", "-C", self.repo, "-c", "user.name=T", "-c", "user.email=t@e", "rebase", "main"]
        )
        self.assertNotEqual(0, stopped.returncode, "no conflict; the case proves nothing")
        path = os.path.join(self.repo, "shared.txt")
        with open(path, "w", encoding="utf-8", newline="\n") as handle:
            handle.write("from both\n")
        self.git(self.repo, "add", "shared.txt")
        self.git(self.repo, "-c", "core.editor=true", "rebase", "--continue")
        self.git(self.repo, "switch", "main")
        # Rewritten, and still on its branch alone: the main branch has no version of it.
        self.assertEqual([reference], self.names())
        self.git(self.repo, "merge", "--ff-only", "topic")
        self.assertEqual([], self.names())

    def test_a_commit_amended_with_other_content_has_landed(self) -> None:
        self.git(self.repo, "switch", "-c", "topic")
        old = self.written("work.txt", "first\n")
        self.closed("Amended", old)
        for name, text in (("work.txt", "second\n"), ("more.txt", "more\n")):
            with open(os.path.join(self.repo, name), "w", encoding="utf-8") as handle:
                handle.write(text)
        self.git(self.repo, "add", "work.txt", "more.txt")
        self.git(self.repo, "commit", "--amend", "-m", "feat: under another subject")
        self.git(self.repo, "switch", "main")
        self.assertEqual(1, self.listed()["total"])
        self.git(self.repo, "merge", "--ff-only", "topic")
        self.assertEqual([], self.names())

    def test_a_commit_that_only_resembles_one_there_stays_on_the_list(self) -> None:
        self.written("work.txt", "on main\n")
        self.closed("Version", self.dropped("work.txt", "the first version\n"))
        other = "--author=Somebody Else <else@example.invalid>"
        stays = {
            self.closed("Of another author", self.dropped("work.txt", "theirs\n", other)),
            self.closed("Of the next second", self.dropped("work.txt", "next\n", at=self.LATER)),
            self.closed("Of another file", self.dropped("other.txt", "elsewhere\n")),
        }
        # As like the one there as the version is, and a branch still holds it.
        self.git(self.repo, "switch", "-c", "kept", "start")
        kept = self.written("work.txt", "kept\n")
        self.git(self.repo, "switch", "main")
        stays.add(self.closed("On a branch", kept))
        self.assertEqual(stays, set(self.names()))
        self.git(self.repo, "branch", "-D", "kept")
        self.assertEqual(3, self.listed()["total"])


def _work(name: str, count: int) -> list[str]:
    return [f"line {number} of the {name} work" for number in range(count)]


class CarriedTests(UnlandedCase):
    """A commit whose work reached `main` inside one commit with other work, and what only
    looks so. Which of its lines are there is what each test wrote there."""

    def put(self, files: dict[str, list[str]], subject: str) -> str:
        for name, lines in files.items():
            path = os.path.join(self.repo, name)
            os.makedirs(os.path.dirname(path), exist_ok=True)
            with open(path, "w", encoding="utf-8", newline="\n") as handle:
                handle.write("\n".join(lines) + "\n")
            self.git(self.repo, "add", name)
        self.git(self.repo, "commit", "-m", subject)
        return self.git(self.repo, "rev-parse", "HEAD")

    def aside(self, name: str, files: dict[str, list[str]], start: str = "start") -> str:
        """A commit on a branch of its own, attached to a closed item of the same name."""

        self.git(self.repo, "switch", "-c", name.replace(" ", "-"), start)
        commit = self.put(files, f"feat: {name}")
        self.git(self.repo, "switch", "main")
        self.closed(name, commit)
        return commit

    def left(self) -> set[str]:
        return {item["title"] for item in self.listed()["items"]}

    def test_work_joined_with_other_work_in_one_commit_has_landed(self) -> None:
        whole, most, trial = _work("whole", 4), _work("most", 8), _work("trial", 8)
        self.aside("whole", {"src/a.txt": whole, "src/é c.txt": _work("second", 4)})
        self.aside("most", {"src/b.txt": most})
        self.aside("trial", {"src/c.txt": trial})
        self.aside("elsewhere", {"src/d.txt": _work("elsewhere", 4)})
        self.aside("one short line", {"src/e.txt": ["return None"]})
        self.assertEqual(5, len(self.left()))
        self.put(
            {
                "src/a.txt": ["other work here", *whole],
                "src/é c.txt": ["other work here", *_work("second", 4)],
                # Three quarters of its lines, and under.
                "src/b.txt": [*most[:6], "solved another way", "and once more"],
                "src/c.txt": [*trial[:5], "what replaced the trial"],
                "src/other.txt": _work("elsewhere", 4),
                "src/e.txt": ["return None", "of other work"],
            },
            "feat: several works at once",
        )
        self.assertEqual({"trial", "elsewhere", "one short line"}, self.left())

    def test_lines_the_main_branch_had_before_the_branch_left_it_prove_nothing(self) -> None:
        lines = _work("undone", 4)
        self.put({"src/a.txt": lines}, "feat: tried first")
        self.put({"src/a.txt": ["undone"]}, "revert: the first try")
        self.aside("tried again", {"src/a.txt": lines}, start="main")
        self.put({"src/z.txt": ["and main goes on"]}, "feat: go on")
        self.assertEqual({"tried again"}, self.left())

    def test_only_the_new_commits_of_the_main_branch_are_read_for_the_rest(self) -> None:
        lines = _work("slow", 8)
        self.aside("slow", {"src/a.txt": lines})
        self.put({"src/a.txt": lines[:4]}, "feat: the first half and more")
        self.assertEqual({"slow"}, self.left())
        half = self.git(self.repo, "rev-parse", "main")
        self.put({"src/a.txt": ["all rewritten", *lines[4:]]}, "feat: the second half and more")
        with mock.patch.object(
            git_commits, "lines_since", side_effect=git_commits.lines_since
        ) as read:
            self.assertEqual(set(), self.left())
        self.assertEqual([(half,)], [call.args[1] for call in read.call_args_list])
        # A main branch taken back to where it was no longer has the work.
        self.git(self.repo, "reset", "--hard", half)
        self.assertEqual({"slow"}, self.left())

    def test_a_build_of_files_a_program_writes_is_no_missing_work(self) -> None:
        built = {"dist/app.js": _work("built", 4)}
        self.aside("build alone", built)
        self.aside("build beside work", {**built, "src/a.txt": _work("own", 4)})
        self.aside("work", {"src/b.txt": _work("other", 4)})
        self.assertEqual({"build alone", "build beside work", "work"}, self.left())
        self.put(
            {".gitattributes": ["dist/** linguist-generated"], "src/a.txt": _work("own", 5)},
            "feat: the work and what else there is",
        )
        answer = self.listed()
        self.assertEqual(["work"], [item["title"] for item in answer["items"]])
        self.assertEqual([{"reason": "no_change", "items": 1}], answer["unchecked"])


class StillOpenTests(UnlandedCase):
    """The open tasks whose code is on the main branch and that nothing else holds open."""

    def untouched(self, title: str, *attached: str, hours: int = 73) -> str:
        """An open task with these commits that nobody touched for so many hours."""

        reference = self.item(title, *attached)
        self.age(title, hours)
        return reference

    def age(self, title: str, hours: int) -> None:
        moment = f"-{hours} hours"
        for table in ("work_item_events", "work_items"):
            self.conn.execute(
                f"UPDATE {table} SET created_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?)"
                " WHERE work_item_id = (SELECT work_item_id FROM work_items WHERE title = ?)",
                (moment, title),
            )
        self.conn.commit()

    def open(self, **query: str) -> list[str]:
        return [item["reference"] for item in self.listed(**query)["still_open"]["items"]]

    def test_a_task_with_all_its_code_there_is_named_until_somebody_touches_it(self) -> None:
        shipped = self.commit(self.repo, "feat: shipped")
        picked, _integrated = self.carried("feat: carried over")
        later = self.untouched("Later", shipped)
        first = self.untouched("First", shipped, picked, hours=200)
        self.untouched("Touched two days ago", shipped, hours=48)
        answer = self.listed()
        self.assertEqual((0, 2), (answer["total"], answer["still_open"]["total"]))
        item, other = answer["still_open"]["items"]
        self.assertEqual((first, later), (item["reference"], other["reference"]))
        self.assertEqual(
            [
                {
                    "repository": PROJECT,
                    "display_name": item["commits"][0]["display_name"],
                    "hash": commit,
                    "subject": subject,
                    "main": "main",
                }
                for commit, subject in (
                    (shipped, "feat: shipped"),
                    (picked, "feat: carried over"),
                )
            ],
            item["commits"],
        )
        self.assertEqual([first], self.open(limit="1"))
        service.create_planning_space(self.conn, name="Other", key="OTHER")
        self.assertEqual([], self.open(space="OTHER"))
        service.comment_work_item(self.conn, first, "Looked at it.")
        self.conn.commit()
        self.assertEqual([later], self.open())

    def test_a_task_that_something_else_keeps_open_is_not_named(self) -> None:
        shipped = self.commit(self.repo, "feat: shipped")
        [aside] = self.branch("feat-side", "feat: on the side")
        named = self.untouched("Done and forgotten", shipped)
        self.untouched("Partly on a side branch", shipped, aside)
        steps = self.untouched("With a step left", shipped)
        ticked = self.untouched("With its steps done", shipped)
        waits = self.untouched("Waits for another", shipped)
        self.untouched("Deferred", shipped)
        for reference, done in ((steps, False), (ticked, True)):
            service.set_checklist(
                self.conn, reference, [{"text": "one", "done": True}, {"text": "two", "done": done}]
            )
        service.link_work_items(self.conn, self.item("Blocker"), waits, "blocks")
        self.conn.execute(
            "UPDATE work_items SET state_id = (SELECT s.state_id FROM workflow_states s"
            " WHERE s.workflow_id = work_items.workflow_id AND s.category = 'deferred')"
            " WHERE title = 'Deferred'"
        )
        for title in ("With a step left", "With its steps done", "Waits for another"):
            self.age(title, 73)
        self.assertEqual({named, ticked}, set(self.open()))


class UncheckedTests(UnlandedCase):
    def test_a_commit_that_cannot_be_compared_is_counted_and_never_called_missing(self) -> None:
        [pruned] = self.branch("topic", "feat: pruned")
        self.closed("Pruned", pruned)
        self.remove_the_branch(pruned)
        self.closed("Elsewhere", ("nowhere", "a" * 40, "feat: elsewhere"))
        self.branch("feat-side", "feat: merged there")
        self.git(self.repo, "switch", "-c", "gathering", "start")
        self.git(self.repo, "merge", "--no-ff", "-m", "chore: gather", "feat-side")
        merge = self.git(self.repo, "rev-parse", "HEAD")
        self.git(self.repo, "switch", "main")
        self.closed("Merge alone", merge)
        self.closed("Merge beside what landed", merge, self.commit(self.repo, "feat: here"))
        self.assertEqual(
            {
                "total": 0,
                "recent": 0,
                "unchecked": [
                    {"reason": "gone", "items": 1},
                    {"reason": "no_repository", "items": 1},
                    {"reason": "no_change", "items": 1},
                ],
                "items": [],
                "still_open": NONE_OPEN,
            },
            self.listed(),
        )

    def test_a_commit_recorded_with_no_repository_is_found_by_its_hash(self) -> None:
        [side] = self.branch("feat-side", "feat: on the side")
        self.closed("Landed", (None, self.git(self.repo, "rev-parse", "main")[:8], "chore"))
        self.closed("Nowhere", (None, "a" * 40, "feat: nowhere"))
        named = self.closed("Side", (None, side[:8], "feat: on the side"))
        answer = self.listed()
        self.assertEqual([named], [item["reference"] for item in answer["items"]])
        self.assertEqual(PROJECT, answer["items"][0]["commits"][0]["repository"])
        self.assertEqual([{"reason": "gone", "items": 1}], answer["unchecked"])

    def test_the_main_branch_is_the_one_the_repository_names(self) -> None:
        [commit] = self.branch("feat-side", "feat: on the side")
        reference = self.closed("Side", commit)
        # The usual name while there is one, none when two could be meant or none is there.
        self.assertEqual([reference], self.names())
        self.git(self.repo, "branch", "master", "feat-side")
        unknown = {
            "total": 0,
            "recent": 0,
            "unchecked": [{"reason": "no_main_branch", "items": 1}],
            "items": [],
            "still_open": NONE_OPEN,
        }
        self.assertEqual(unknown, self.listed())
        self.git(self.repo, "branch", "-D", "master")
        self.git(self.repo, "branch", "-m", "main", "production")
        self.assertEqual(unknown, self.listed())
        # `origin` names it whatever it is called, and what was fetched from there counts.
        remote = "refs/remotes/origin/"
        self.git(self.repo, "update-ref", f"{remote}production", "production")
        self.git(self.repo, "symbolic-ref", f"{remote}HEAD", f"{remote}production")
        answer = self.listed()
        self.assertEqual("production", answer["items"][0]["commits"][0]["main"])
        self.git(self.repo, "update-ref", f"{remote}production", commit)
        self.assertEqual(0, self.listed()["total"])

    def test_a_repository_git_cannot_read_leaves_the_rest_of_the_list(self) -> None:
        [commit] = self.branch("feat-side", "feat: on the side")
        named = self.closed("Side", commit)
        broken = os.path.join(self.home.name, "broken")
        os.makedirs(os.path.join(broken, ".git"))
        self.projects["broken"] = broken
        self.closed("Broken", ("broken", "a" * 40, "feat: there"))
        answer = self.listed()
        self.assertEqual([named], [item["reference"] for item in answer["items"]])
        self.assertEqual([{"reason": "unreadable", "items": 1}], answer["unchecked"])

    def test_a_registry_that_cannot_be_read_refuses_the_read(self) -> None:
        with (
            mock.patch.object(project_registry, "_read_registry_bytes", side_effect=OSError),
            self.assertRaises(commits.UnknownProjectsError),
        ):
            self.listed()


class ReadTests(UnlandedCase):
    def test_a_read_after_a_commit_asks_what_only_the_new_commits_change(self) -> None:
        [side] = self.branch("feat-side", "feat: on the side")
        self.closed("Side", side)
        with mock.patch.object(
            git_commits, "changed_files", side_effect=git_commits.changed_files
        ) as read:
            self.assertEqual(1, self.listed()["total"])
            self.assertEqual(1, self.listed()["total"])
            self.assertEqual(1, read.call_count)
            new = self.commit(self.repo, "feat: next")
            self.assertEqual(1, self.listed()["total"])
        self.assertEqual([new], read.call_args_list[-1].args[1])
        self.assertEqual(2, read.call_count)

    def test_a_branch_of_origin_is_named_only_where_no_branch_here_is_the_same(self) -> None:
        first, second = self.branch("feat-side", "feat: first", "feat: second")
        self.git(self.repo, "update-ref", "refs/remotes/origin/feat-side", second)
        self.git(self.repo, "branch", "-f", "feat-side", first)
        found = landed.compare(self.repo, [first, second])
        self.assertEqual(
            {first: ("feat-side",), second: ("origin/feat-side",)},
            found.missing,
        )


class KeptTests(UnlandedCase):
    """What a process leaves beside the store for the next one."""

    def setUp(self) -> None:
        super().setUp()
        self.kept = landed_known.path_for(self.database)

    def next_process(self) -> None:
        landed._REPOSITORIES.clear()

    def reads(self) -> tuple[dict, int]:
        """The next process's answer, and how many times it read what commits change."""

        self.next_process()
        with contextlib.ExitStack() as stack:
            spies = [
                stack.enter_context(
                    mock.patch.object(git_commits, name, side_effect=getattr(git_commits, name))
                )
                for name in ("changed_files", "added_lines", "lines_since", "span_files")
            ]
            answer = self.listed()
        return answer, sum(spy.call_count for spy in spies)

    def test_the_next_process_reads_only_what_is_new(self) -> None:
        self.closed("Side", *self.branch("feat-side", "feat: one", "feat: two"))
        first = self.listed()
        self.assertEqual(1, first["total"])
        self.assertEqual((first, 0), self.reads())
        self.commit(self.repo, "feat: next")
        answer, count = self.reads()
        self.assertEqual(first, answer)
        self.assertGreater(count, 0)
        self.assertEqual((first, 0), self.reads())

    def test_a_file_that_cannot_be_used_costs_a_read_and_no_answer(self) -> None:
        self.closed("Side", *self.branch("feat-side", "feat: one"))
        first = self.listed()

        def damaged() -> None:
            with open(self.kept, "wb") as handle:
                handle.write(b"no database at all, " * 100)

        def of_another_build() -> None:
            with contextlib.closing(sqlite3.connect(self.kept)) as conn:
                conn.execute("UPDATE known SET value = x'00'")
                conn.execute(f"PRAGMA user_version = {landed_known.FORMAT + 1}")
                conn.commit()

        for spoil in (damaged, of_another_build):
            with self.subTest(spoil.__name__):
                spoil()
                answer, count = self.reads()
                self.assertEqual(first, answer)
                self.assertGreater(count, 0)
                self.assertEqual((first, 0), self.reads())

    def test_a_commit_that_came_after_it_was_missed_is_found_on_its_branch(self) -> None:
        other = os.path.join(self.home.name, "other")
        self.git(self.repo, "clone", "--quiet", self.repo, other)
        self.git(other, "switch", "-c", "feat-other")
        commit = self.commit(other, "feat: made elsewhere")
        self.closed("Short", (None, commit[:9], "feat: made elsewhere"))
        self.assertEqual([{"reason": "gone", "items": 1}], self.listed()["unchecked"])
        self.next_process()
        self.git(self.repo, "fetch", "--quiet", other, "feat-other:feat-other")
        [item] = self.listed()["items"]
        self.assertEqual(["feat-other"], item["commits"][0]["branches"])

    def test_the_pass_ahead_keeps_what_git_says_of_the_commits_of_open_work(self) -> None:
        here = self.commit(self.repo, "feat: here")
        [side] = self.branch("feat-side", "feat: on the side")
        self.item("Under way", here, side, ("nowhere", "a" * 40, "feat: elsewhere"))

        def known(recorded: str, project: str = PROJECT) -> dict | None:
            return landings.known(self.conn).get(landings.key((project, recorded)))

        self.assertIsNone(known(side), "a commit nobody asked about is not called missing")
        unlanded.ahead(self.conn)
        self.assertEqual(
            {"state": "missing", "main": "main", "branches": ["feat-side"], "branches_total": 1},
            known(side),
        )
        at_once = known(here) or {}
        self.assertEqual(("landed", None), (at_once["state"], at_once["at"]))
        self.assertRegex(str(at_once["seen"]), r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")
        self.assertIsNone(known("a" * 40, "nowhere"), "no repository says nothing of it")
        # A repository Git cannot read this time says nothing new.
        with mock.patch.object(landed, "compare", side_effect=git_commits.GitReadError("busy")):
            unlanded.ahead(self.conn)
        self.assertEqual("missing", (known(side) or {})["state"])
        self.git(self.repo, "merge", "--no-ff", "-m", "chore: merge", "feat-side")
        unlanded.ahead(self.conn)
        merged = known(side) or {}
        self.assertEqual("landed", merged["state"])
        self.assertRegex(str(merged["at"]), r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$")

    def test_what_cannot_be_compared_any_more_keeps_the_answer_it_had(self) -> None:
        here = self.commit(self.repo, "feat: here")
        [side] = self.branch("feat-side", "feat: on the side")
        self.git(self.repo, "merge", "--no-ff", "-m", "chore: merge", "feat-side")
        joined = self.git(self.repo, "rev-parse", "HEAD")
        self.git(self.repo, "switch", "-c", "feat-late")
        late = self.commit(self.repo, "feat: late")
        self.git(self.repo, "merge", "--no-ff", "-m", "chore: join", "-s", "ours", "start")
        self.git(self.repo, "switch", "main")
        self.item("Under way", here, side, joined, late)

        def said() -> dict:
            return dict(landings.known(self.conn))

        unlanded.ahead(self.conn)
        first = said()
        self.assertEqual("missing", first[landings.key((PROJECT, late))]["state"])
        self.assertEqual("landed", first[landings.key((PROJECT, side))]["state"])

        def no_main_branch() -> None:
            self.git(self.repo, "switch", "-c", "other")
            self.git(self.repo, "branch", "-D", "main")

        def no_repository() -> None:
            os.rename(os.path.join(self.repo, ".git"), os.path.join(self.repo, "gone"))

        for lose in (no_main_branch, no_repository):
            with self.subTest(lose.__name__):
                lose()
                self.next_process()
                unlanded.ahead(self.conn)
                self.assertEqual(first, said())

    def test_a_commit_of_no_project_is_not_gone_while_a_repository_cannot_be_read(self) -> None:
        self.closed("Homeless", (None, "a" * 40, "feat: somewhere"))
        self.assertEqual([{"reason": "gone", "items": 1}], self.listed()["unchecked"])
        with mock.patch.object(landed, "compare", side_effect=git_commits.GitReadError("busy")):
            self.assertEqual([{"reason": "unreadable", "items": 1}], self.listed()["unchecked"])

    def test_the_listener_reads_ahead_of_the_page(self) -> None:
        self.closed("Side", *self.branch("feat-side", "feat: one"))
        self.next_process()
        said: list[str] = []
        read = threading.Event()

        def noted(*args: Any, **options: Any) -> dict:
            try:
                return whole(*args, **options)
            finally:
                read.set()

        whole = unlanded.read
        with (
            mock.patch.object(housekeeping, "LANDED_START_SECONDS", 0),
            mock.patch.object(store, "db_path", return_value=self.database),
            mock.patch.object(unlanded, "read", side_effect=noted),
        ):
            loop = housekeeping.start_landed(said.append)
            try:
                self.assertTrue(read.wait(60))
            finally:
                loop.stop()
        self.assertEqual([], said)
        self.assertEqual(1, self.listed()["total"])
        answer, count = self.reads()
        self.assertEqual((1, 0), (answer["total"], count))
