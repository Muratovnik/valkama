"""The closed items whose code is not on the main branch, over real repositories.

Every commit is made, carried, squashed and pruned by git, as the release check's cases
are (`test_released`), since each case is a claim about what git keeps. Whether an item
belongs on the list follows from how its commit was brought to `main` in the test, or was
not, never from what the read computes.
"""

from __future__ import annotations

import os
from unittest import mock

from server import git_commits, landed, processes
from server.planning import api, commits, model, service
from server.projects import project_registry
from tests.test_released import PROJECT, SPACE, ReleasedTestCase

LIST = "/api/planning/commits/unlanded"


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
        self.assertEqual({"total": 0, "recent": 0, "unchecked": [], "items": []}, self.listed())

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
