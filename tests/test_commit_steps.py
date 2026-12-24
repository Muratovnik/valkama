"""What a record of a commit owes once the working copy that made it is not the one judged."""

from __future__ import annotations

import json
import os
import shutil
from collections.abc import Mapping, Sequence
from pathlib import Path
from unittest import mock

from tests import run_record, unit_environment
from tests.chain_fixtures import AUDIT, LINT, SUBJECTS, TYPOS, ChainCase, Step

VALUES = ".publication-private-values"
OWNER_AUDIT: Step = ("owner-audit", [*AUDIT[1], "--owner"], "", 0, "")


class CommitStepTests(ChainCase):
    def setUp(self) -> None:
        super().setUp()
        self.private = self.root / "private"
        self.private.mkdir()
        (self.private / VALUES).write_text("a made-up value\n", encoding="utf-8")
        self.git("config", "releasekit.privateRoot", str(self.private))

    def observed(
        self,
        run: str,
        steps: Sequence[Step],
        tree: Path | None = None,
        environment: Mapping[str, str] | None = None,
    ) -> Path:
        """A record of `steps` with what `run` and `gates` observe of each."""

        path = self.record(run, steps, tree=tree)
        record = json.loads(path.read_bytes())
        given = os.environ if environment is None else environment
        for entry in record["steps"]:
            with unit_environment.observe(entry["argv"], Path(entry["cwd"]), given) as evidence:
                pass
            entry.update(evidence)
        path.write_text(json.dumps(record), encoding="utf-8")
        return path

    def rewritten(self, path: Path, name: str, **tree: object) -> Path:
        record = json.loads(path.read_bytes())
        record["tree"].update(tree)
        out = self.repo / "tmp" / name
        shutil.copytree(path.parent, out)
        (out / run_record.NAME).write_text(json.dumps(record), encoding="utf-8")
        return out

    def test_a_record_of_a_commit_counts_in_another_clean_copy_and_after_its_own_is_gone(
        self,
    ) -> None:
        steps = [TYPOS, SUBJECTS, AUDIT, OWNER_AUDIT, LINT]
        made = self.observed("made", steps, tree=self.other)
        self.assertEqual(self.head(self.other), self.head())
        kept = self.repo / "tmp" / "kept"
        shutil.copytree(made.parent, kept)
        own = self.record("own", [LINT])

        for name, records in {"alone": [made], "beside one of its own": [own, made]}.items():
            with self.subTest(name):
                code, said = self.judged(*records, required=["typos", "owner-audit"])
                self.assertEqual(run_record.PASSED, code, said)
                self.assertIn("another clean copy of the same commit", said)

        # A failure there is a failure here.
        failed = self.record("failed", [("typos", TYPOS[1], "", 2, "")], tree=self.other)
        code, said = self.judged(failed)
        self.assertEqual(run_record.FAILED, code, said)

        self.git("worktree", "remove", "--force", str(self.other))
        self.assertFalse(self.other.exists())
        code, said = self.judged(kept, required=["typos", "owner-audit"])
        self.assertEqual(run_record.PASSED, code, said)

        self.write("docs/rules.md", "new rules\n")
        with self.subTest("uncommitted changes here"):
            code, said = self.judged(kept)
            self.assertEqual(run_record.REFUSED, code, said)
        self.commit("docs: change the rules")
        with self.subTest("another commit"):
            code, said = self.judged(self.record("next", [LINT]), kept)
            self.assertEqual(run_record.REFUSED, code, said)
            for name in ("typos", "python-tests-commit_subjects.py", "audit", "owner-audit"):
                self.assertIn(f"step {name} reads every file or commit", said)

    def test_a_copy_not_known_to_be_the_same_counts_for_nothing(self) -> None:
        made = self.observed("made", [TYPOS, SUBJECTS], tree=self.other)
        others: dict[str, dict[str, object]] = {
            "another repository": {"repository": str(self.root / "clone" / ".git")},
            "no repository named": {"repository": None},
            "uncommitted changes there": {"dirty": True, "changes": "0" * 64},
        }
        for name, tree in others.items():
            with self.subTest(name):
                other = self.rewritten(made, name.replace(" ", "-"), **tree)
                self.assertEqual(run_record.REFUSED, self.judged(other)[0])

    def test_an_audit_counts_elsewhere_only_under_the_policy_it_applied(self) -> None:
        def verdict(made: Path) -> int:
            return self.judged(self.record("own", [TYPOS, SUBJECTS]), made)[0]

        made = self.observed("made", [AUDIT], tree=self.other)
        self.assertEqual(run_record.PASSED, verdict(made))
        unobserved = self.record("unobserved", [AUDIT], tree=self.other)
        self.assertEqual(run_record.REFUSED, verdict(unobserved))

        (self.private / VALUES).write_text("another made-up value\n", encoding="utf-8")
        self.assertEqual(run_record.REFUSED, verdict(made), "other private values")
        (self.private / VALUES).write_text("a made-up value\n", encoding="utf-8")
        self.assertEqual(run_record.PASSED, verdict(made), "the control")
        with mock.patch.dict(os.environ, {"RELKIT_PRIVATE_ROOT": str(self.root / "none")}):
            self.assertEqual(run_record.REFUSED, verdict(made), "another private root")

        # Without a setting `--owner` finds a sibling of the checkout, another for each one.
        self.git("config", "--unset", "releasekit.privateRoot")
        self.assertEqual(run_record.REFUSED, verdict(made), "no policy")
        plain = self.observed("plain", [AUDIT], tree=self.other)
        self.assertEqual(run_record.PASSED, verdict(plain))
        sibling = self.observed("sibling", [OWNER_AUDIT], tree=self.other)
        self.assertEqual(run_record.REFUSED, verdict(sibling))

    def test_a_command_that_may_read_the_copy_itself_counts_only_there(self) -> None:
        python = SUBJECTS[1][0]
        for argv in (
            ["C:/tools/typos.exe", "tmp"],
            ["git", "status", "--porcelain", "--ignored"],
            [python, "tests/commit_subjects.py", "--install-hook"],
            [*AUDIT[1][:-1], "--staged"],
        ):
            with self.subTest(argv=argv):
                made = self.observed("made", [("step", argv, "", 0, "")], tree=self.other)
                code, said = self.judged(self.record("own", [TYPOS]), made)
                self.assertEqual(run_record.REFUSED, code, said)
                self.assertIn("step step reads every file or commit", said)
