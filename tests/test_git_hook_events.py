"""Exercise the recording side of the installed hooks against a real, isolated checkout."""

from __future__ import annotations

import json
import os
import unittest
from pathlib import Path
from unittest import mock

from server.hooks import git_hook

from .commit_fixtures import CALL, CLAUDE, CODEX, PROJECT, CommitPlace

#: The document its made-up repositories hold, never this repository's.
NAMES_ONLY = ("README.md",)


class GitHookEventTests(unittest.TestCase):
    """Git makes the history, and the same process as the test records each event."""

    def setUp(self) -> None:
        self.place = CommitPlace(self)
        self.repo = self.place.repository
        environment = mock.patch.dict(os.environ, self.place.environ, clear=True)
        environment.start()
        self.addCleanup(environment.stop)
        self.source = self.place.sessions(
            CLAUDE_CODE_SESSION_ID=CLAUDE, CODEX_THREAD_ID=CODEX, CODEX_TOOL_CALL_ID=CALL
        )

    def git(self, *args: str) -> None:
        self.place.git(self.repo, *args)

    def head(self) -> str:
        result = self.place.git(self.repo, "rev-parse", "--verify", "HEAD")
        return result.stdout.decode("ascii").strip()

    def event(self, *args: str, stdin: str | None = None) -> list[str]:
        return git_hook.run(list(args), self.source, cwd=str(self.repo), stdin=stdin)

    def record(self, *args: str, stdin: str | None = None) -> dict:
        files = self.event(*args, stdin=stdin)
        self.assertEqual(2, len(files), args)
        records = [json.loads(Path(path).read_bytes()) for path in files]
        for record in records:
            self.assertEqual(records[0], record)
            self.assertEqual(PROJECT, record["project_id"])
            self.assertEqual(args[0], record["event"])
            self.assertEqual(CLAUDE, record["claude"]["session_id"])
            self.assertEqual(CODEX, record["codex"]["session_id"])
            self.assertEqual(CALL, record["codex"]["tool_call_id"])
        return records[0]

    def test_renaming_a_file_to_head_still_records_the_commit(self) -> None:
        parent = self.place.head()
        self.git("mv", "README.md", "HEAD")
        self.git("commit", "-qm", "rename")
        [commit] = self.record("post-commit")["commits"]
        self.assertEqual(self.head(), commit["hash"])
        self.assertEqual([parent], commit["parents"])

    def test_a_unicode_line_separator_in_the_subject_is_data(self) -> None:
        subject = "group\u2028name"
        self.git("commit", "--allow-empty", "-qm", subject)
        [commit] = self.record("post-commit")["commits"]
        self.assertEqual(subject, commit["subject"])

    def test_merge_keeps_both_parents_in_order_but_only_the_new_commit(self) -> None:
        self.git("checkout", "-qb", "side")
        self.place.commit(self.repo, "side")
        side = self.place.head()
        self.git("checkout", "-q", "main")
        self.place.commit(self.repo, "main")
        main = self.place.head()
        self.git("merge", "-q", "--no-edit", "side")
        [commit] = self.record("post-merge", "0")["commits"]
        self.assertEqual(self.place.head(), commit["hash"])
        self.assertEqual([main, side], commit["parents"])
        self.assertEqual([], self.event("post-merge", "1"))

    def test_a_merge_that_brings_a_file_named_head_is_recorded(self) -> None:
        before = self.place.head()
        self.git("checkout", "-qb", "side")
        self.git("mv", "README.md", "HEAD")
        self.git("commit", "-qm", "rename")
        side = self.head()
        self.git("checkout", "-q", "main")
        self.git("merge", "-q", "--no-ff", "--no-edit", "side")
        [commit] = self.record("post-merge", "0")["commits"]
        self.assertEqual(self.head(), commit["hash"])
        self.assertEqual([before, side], commit["parents"])

    def test_an_unregistered_repository_or_a_missing_one_leaves_no_record(self) -> None:
        for folder in (self.place.home, self.place.space):
            with self.subTest(folder=folder):
                self.assertEqual([], git_hook.run(["post-commit"], self.source, cwd=str(folder)))
        self.assertEqual([], self.place.everywhere())

    def test_a_persons_commit_and_a_protected_store_leave_no_record(self) -> None:
        self.assertEqual([], git_hook.run(["post-commit"], self.place.environ, cwd=str(self.repo)))
        self.source["VALKAMA_PROTECTED_STORE"] = str(self.place.store)
        self.assertEqual([], self.event("post-commit"))
        self.assertEqual([], self.place.everywhere())

    def test_a_rebase_reports_only_its_rewrite_not_the_intermediate_commit(self) -> None:
        head = self.head()
        (self.repo / ".git" / "rebase-merge").mkdir()
        self.assertEqual([], self.event("post-commit"))
        self.assertEqual([], self.place.everywhere())
        self.record("post-rewrite", "rebase", stdin=f"{head} {head}\n")

    def test_a_linked_worktree_reports_the_main_root_and_observes_its_own_rebase(self) -> None:
        linked = self.place.base / "linked\u2028checkout"
        self.git("worktree", "add", "-q", "--detach", str(linked))
        self.repo = linked
        record = self.record("post-commit")
        self.assertEqual(self.place.repository.resolve().as_posix(), record["root"])
        path = self.place.git(
            linked, "rev-parse", "--path-format=absolute", "--git-path", "rebase-apply"
        )
        Path(path.stdout.decode("utf-8").rstrip("\r\n")).mkdir()
        self.assertEqual([], self.event("post-commit"))

    def test_a_fast_forward_to_a_single_parent_commit_records_nothing(self) -> None:
        self.git("checkout", "-qb", "side")
        self.place.commit(self.repo, "side")
        self.git("checkout", "-q", "main")
        self.git("merge", "-q", "--ff-only", "side")
        self.assertEqual([], self.event("post-merge", "0"))
        self.assertEqual([], self.place.everywhere())

    def test_a_squash_keeps_both_pairs_and_logs_the_result_once(self) -> None:
        first = self.place.head()
        self.place.commit(self.repo, "second")
        second = self.place.head()
        self.git("reset", "--soft", first)
        self.git("commit", "--amend", "-qm", "combined")
        new = self.place.head()
        record = self.record("post-rewrite", "rebase", stdin=f"{first} {new}\n{second} {new}\n")
        self.assertEqual([new], [commit["hash"] for commit in record["commits"]])
        self.assertEqual([{"from": old, "to": new} for old in (first, second)], record["rewritten"])

    def test_git_rejecting_one_rewrite_target_leaves_no_partial_record(self) -> None:
        head = self.place.head()
        missing = "f" * len(head)
        pairs = f"{head} {head}\n{head} {missing}\n"
        self.assertEqual([], self.event("post-rewrite", "rebase", stdin=pairs))
        self.assertEqual([], self.place.everywhere())
