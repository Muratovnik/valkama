"""A guide names a tab, a button or a setting in the words the interface has.

A reader looks on the screen for the words a guide sets in bold. When a control is
renamed or removed, the guide keeps the old words and nothing fails, so the reader
searches for a tab that is not there. This check reads each label of a document and
finds it among the English messages the browser loads.

Read: the guides, the README and the product model.

Bold marks one of two things:

- a run-in head, the first words of a paragraph or a list item, which name what follows.
  It ends in a punctuation mark inside the bold, or a dash or a middle dot stands after it;
- anywhere else, a label of the interface. Its letters and their case are the message's.
  An ellipsis or a colon at the end of the message may be left out, and so may a count
  that follows a mark, as in `Start all: {n}`. `**Settings → General**` is a path, and
  each step of it is a label.

A key goes in `<kbd>`, a term or a label of Windows in italics, and what a file or a
command holds in backticks. None of these is read here. Not caught: a label that left its
screen and still stands on another one, because the dictionary has it.

Bold words the messages do not have as they stand are listed below, each for its
document: `FILLED` for a label with a value put into its message, with that message,
`ELSEWHERE` for a label another program of this repository draws, with the file that has
the words, and `NOT_LABELS` with the reason. An entry that covers nothing fails here.
"""

from __future__ import annotations

import re
import unittest
from collections.abc import Iterable
from pathlib import Path
from typing import ClassVar, NamedTuple

from tests.message_catalog import dictionary, messages
from tests.test_docs_lifecycle import GUIDES, PRODUCT_MODEL, ROOT

#: The directories this module reads whole, as tests/affected.py takes them.
READS_DIRECTORIES = ("docs",)

#: The documents that send a reader to the interface.
GUARDED = (ROOT / "README.md", PRODUCT_MODEL, *sorted(GUIDES.glob("*.md")))

#: Labels with a value in them, by document, with the message that takes the value.
FILLED: dict[str, dict[str, str]] = {
    "docs/guides/planning.md": {
        "Back to Kanban": "Back to {view}",
        "Keep in Triage": "Keep in {state}",
    },
}

#: Labels the browser does not draw, by document, with the file that has the words.
ELSEWHERE: dict[str, dict[str, str]] = {
    # What `valkama setup` prints as the title of a step.
    "README.md": {
        "Claude Code registration": "server/ops/setup.py",
        "Codex registration": "server/ops/setup.py",
        "Git commit hook": "server/ops/setup.py",
    },
    # The menus of the two icons by the clock.
    "docs/guides/desktop-and-tray.md": {
        "Restart the server": "windows/tray.ps1",
        "Open Valkama": "desktop/tray_icon.js",
        "Remove the icon": "desktop/tray_icon.js",
        "Quit Valkama": "desktop/tray_icon.js",
        "Limits over other windows": "desktop/tray_icon.js",
        "Waiting for your answer": "desktop/waiting_questions.js",
    },
}

#: Bold words that name nothing on a screen, by document, with the reason.
NOT_LABELS: dict[str, dict[str, str]] = {
    "README.md": {
        "Python 3.14+": "the one requirement, set in bold for a reader who scans the section",
    },
}

FENCED = re.compile(r"^[ \t]*(```|~~~).*?^[ \t]*\1[ \t]*$", re.DOTALL | re.MULTILINE)
#: Inline code, and bold: each ends in the paragraph it starts in.
INLINE_CODE = re.compile(r"(?<!`)(`+)(?!`)(?:(?!\n[ \t]*\n).)*?(?<!`)\1(?!`)", re.DOTALL)
BOLD = re.compile(r"\*\*(?=\S)((?:(?!\n[ \t]*\n).)+?)(?<=\S)\*\*", re.DOTALL)
#: What stands before the first words of a paragraph or of a list item.
OPENS_BLOCK = re.compile(r"(?:(?:\A|\n[ \t]*\n)[ \t]*|(?:\A|\n)[ \t]*(?:[-*+]|\d+[.)])[ \t]+)\Z")
ENDS_HEAD = re.compile(r"[.,:;?!]\Z")
DASH_AFTER = re.compile(r"\s+[·—]\s")
#: A count after a label: `: {n}`, ` · {n}` or ` ({n})`.
COUNT_AFTER = re.compile(r"\s*(?:[:·]\s*\{\w+\}|\(\{\w+\}\))\Z")


def plain(text: str) -> str:
    """The text with one ordinary space between words and straight apostrophes."""

    return " ".join(text.replace("\u2019", "'").split())


def labels_of(texts: Iterable[str]) -> set[str]:
    """The labels these messages give, in every form a document may write one in."""

    found: set[str] = set()
    for message in texts:
        # A message with plural forms holds them all, with a bar between.
        for form in map(plain, message.split("|")):
            found |= {form, form.rstrip("…:"), COUNT_AFTER.sub("", form)}
    return found


class Label(NamedTuple):
    line: int
    words: str


def _hidden(match: re.Match[str]) -> str:
    """The code's place, with nothing in it to read and its lines kept."""

    return re.sub(r"[^\n]", "`", match[0])


def labels(text: str) -> list[Label]:
    """Every label the text sets in bold, a path as the labels of its steps."""

    text = INLINE_CODE.sub(_hidden, FENCED.sub(_hidden, text))
    found: list[Label] = []
    for bold in BOLD.finditer(text):
        words = plain(bold[1])
        heads = ENDS_HEAD.search(words) or DASH_AFTER.match(text, bold.end())
        if heads and OPENS_BLOCK.search(text, 0, bold.start()):
            continue
        line = text.count("\n", 0, bold.start()) + 1
        found += [Label(line, step) for step in words.split(" → ")]
    return found


def offences(document: str, text: str, interface: set[str]) -> list[str]:
    """Each label the interface does not have and no list above names, by file and line."""

    known = interface.union(
        *(listed.get(document, {}) for listed in (FILLED, ELSEWHERE, NOT_LABELS))
    )
    return [
        f"{document}:{label.line}: {label.words}"
        for label in labels(text)
        if label.words not in known
    ]


def name(path: Path) -> str:
    return path.relative_to(ROOT).as_posix()


class GuideLabelsTests(unittest.TestCase):
    english: ClassVar[list[str]]
    interface: ClassVar[set[str]]
    texts: ClassVar[dict[str, str]]

    @classmethod
    def setUpClass(cls) -> None:
        cls.english = list(messages(dictionary("en")))
        cls.interface = labels_of(cls.english)
        cls.texts = {name(path): path.read_text(encoding="utf-8") for path in GUARDED}

    def test_every_label_a_document_names_is_in_the_interface(self) -> None:
        self.assertGreater(sum(len(labels(text)) for text in self.texts.values()), 100)
        found = [
            offence
            for document, text in self.texts.items()
            for offence in offences(document, text, self.interface)
        ]
        self.assertEqual(
            [],
            found,
            "bold names a label of the interface, in its own words: correct the label, or write"
            " a term in italics; a run-in head ends in a punctuation mark inside the bold",
        )

    def test_a_label_the_interface_loses_is_named_by_file_and_line(self) -> None:
        document = "docs/guides/workspace.md"
        text = self.texts[document]
        lost = labels(text)[0].words
        lines = [label.line for label in labels(text) if label.words == lost]
        self.assertEqual(
            [f"{document}:{line}: {lost}" for line in lines],
            offences(document, text, self.interface - {lost}),
        )

    def test_every_listed_word_stands_in_its_document_and_not_in_the_interface(self) -> None:
        for listed in (FILLED, ELSEWHERE, NOT_LABELS):
            for document, words in listed.items():
                used = {label.words for label in labels(self.texts[document])}
                for word in words:
                    with self.subTest(document=document, word=word):
                        self.assertIn(word, used, "the document no longer sets these words in bold")
                        self.assertNotIn(word, self.interface, "the entry is not needed")

    def test_a_filled_label_fits_a_message_of_the_interface(self) -> None:
        for document, words in FILLED.items():
            for word, message in words.items():
                with self.subTest(document=document, word=word):
                    self.assertIn(message, self.english)
                    before, after = re.split(r"\{\w+\}", message)
                    self.assertTrue(word.startswith(before) and word.endswith(after))
                    value = word.removeprefix(before).removesuffix(after)
                    self.assertIn(value, self.interface)

    def test_a_label_of_another_program_is_in_its_source(self) -> None:
        for document, words in ELSEWHERE.items():
            for word, source in words.items():
                with self.subTest(document=document, word=word):
                    self.assertIn(word, (ROOT / source).read_text(encoding="utf-8-sig"))


class TheRuleTests(unittest.TestCase):
    """What is read as a label, and which spellings of a message a label may take."""

    interface: ClassVar[set[str]] = labels_of(
        (
            "Needs my answer",
            "Kanban",
            "Settings",
            "General",
            "Search…",
            "Start all: {n}",
            "New ({n})",
            "Open space {name}",
            "Reply | Replies",
            "Agent\u2019s\u00a0notes",
        )
    )

    def missing(self, text: str) -> list[str]:
        return offences("a.md", text, self.interface)

    def test_the_labels_an_earlier_guide_kept_after_the_screens_changed(self) -> None:
        # Two passages of the workspace guide, as it named the retired panel.
        earlier = (
            "Select **Needs my answer** to review the queue. Choose **Space\n"
            "contents**, then **Awaiting answer** to see one space.\n"
            "\n"
            "1. Open the board. Its tab stays under **Open work** beside **Kanban**.\n"
        )
        self.assertEqual(
            [
                "a.md:1: Space contents",
                "a.md:2: Awaiting answer",
                "a.md:4: Open work",
            ],
            self.missing(earlier),
        )

    def test_the_forms_a_label_may_take(self) -> None:
        for label in (
            "Needs\n  my answer",
            "Settings → General",
            "Search",
            "Search…",
            "Start all",
            "New",
            "Replies",
            "Agent's notes",
        ):
            with self.subTest(label=label):
                self.assertEqual([], self.missing(f"Select **{label}** there."))

    def test_the_forms_a_label_may_not_take(self) -> None:
        for label, named in (
            ("Needs my", "Needs my"),
            ("needs my answer", "needs my answer"),
            ("Settings → Colours", "Colours"),
            ("Open space", "Open space"),
            ("Start all 12", "Start all 12"),
        ):
            with self.subTest(label=label):
                self.assertEqual([f"a.md:1: {named}"], self.missing(f"Select **{label}** there."))

    def test_a_run_in_head_opens_its_block_and_says_so(self) -> None:
        for head in (
            "**Commits.** Attached by hand.",
            "Text before.\n\n**Why does it wait?** It has a blocker.",
            "- **Automatic links.** Made by the hook.",
            "2. **Add a project.** Under Spaces.",
            "**Release archive** · Download it.",
            "- **Typed refs** — ids and links.",
        ):
            with self.subTest(head=head):
                self.assertEqual([], self.missing(head))
        for label in (
            "**Release archive** opens the page.",
            "- **Typed refs** holds the links.",
            "Select **Commits.** Then read.",
            "The next line opens no block:\n**Commits.** Attached by hand.",
        ):
            with self.subTest(label=label):
                self.assertEqual(1, len(self.missing(label)))

    def test_code_keys_and_italics_are_no_labels(self) -> None:
        text = (
            "```sh\nls **/*.md **/x\n```\n\n"
            "`docs/**` and `**Nothing**`, <kbd>Enter</kbd> and *Size on disk*.\n"
        )
        self.assertEqual([], labels(text))


if __name__ == "__main__":
    unittest.main()
