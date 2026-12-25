"""The messages of a whole journal that hold some words, for the find of a conversation.

A page of a conversation holds thirty blocks and the reader's browser searches only what is
loaded, so a word said an hour earlier was answered with «0 of 0». This looks through every
message of the person and of the agent, in the words the page prints: `fold` compares as the
interface's own `textFold.ts` does, and `_printed` drops the marks of Markdown a reader does not
see. A call and its result are left out: a word of the talk drowned in what the tools had read.

Which lines hold a message is what `transcript_replies` remembers of a journal it read once, so
a later find reads those lines alone. Nothing of what was looked for or found is kept.
"""

from __future__ import annotations

import re
import unicodedata

from . import transcript_replies
from .transcript_window import Window

#: The newest matches answered with; `total` counts them all.
_MOST = 1000
_SPOKEN = frozenset({"user", "assistant"})
#: Stands between two pieces of a text that are apart on the page, so no match spans them.
_BREAK = "\0"
_LINK = re.compile(r"!?\[([^\]\n]*)\]\([^)\n]*\)")
#: Where one piece of a message ends and another begins: an empty line, a heading, a list's
#: item, a quote or a table's row, with the mark that says so.
_APART = re.compile(r"\n(?:[ \t]*\n)+|(?:^|\n)[ \t]*(?:#{1,6}[ \t]|[-*+>][ \t]|\d+[.)][ \t]|\|)|\|")
_MARKS = re.compile(r"\*\*|~~|`+|(?<!\w)[*_](?=\w)|(?<=[\w.,!?»”])[*_](?!\w)")
_SPACE = re.compile(r"\s+")


class _Letters(dict[int, "int | str | None"]):
    """Each character as a find compares it, worked out the first time it is met."""

    def __missing__(self, code: int) -> int | str | None:
        letter: int | str | None = code
        char = chr(code)
        if 0x300 <= code < 0x370:
            # A mark no letter took in: a stress over a Cyrillic vowel, or one more over a Latin.
            letter = None
        elif char == "ё":
            letter = "\u0435"
        elif code > 0x7F and unicodedata.name(char, "").startswith("LATIN"):
            letter = "".join(
                one for one in unicodedata.normalize("NFD", char) if not unicodedata.combining(one)
            )
        self[code] = letter
        return letter


_letters = _Letters()


def fold(text: str) -> str:
    """The text as a find compares it: no case, one space for any, no stress and no «ё»."""

    plain = unicodedata.normalize("NFC", text).lower().translate(_letters)
    return _BREAK.join(_SPACE.sub(" ", part).strip() for part in plain.split(_BREAK))


def _printed(text: str) -> str:
    """A message's words as the page prints them, its pieces kept apart."""

    return _MARKS.sub("", _APART.sub(_BREAK, _LINK.sub(r"\1", text)))


def find(window: Window, words: str) -> dict:
    """The messages holding `words`, oldest first, each with a cursor that opens the journal at it."""

    wanted = fold(words.replace(_BREAK, " "))
    found: list[tuple[int, int]] = []
    if wanted:
        for offset, length in transcript_replies.spoken(window):
            window.handle.seek(offset)
            for part, block in enumerate(window.blocks(window.handle.read(length)) or ()):
                if block["kind"] in _SPOKEN and wanted in fold(
                    _printed(str(block.get("text", "")))
                ):
                    found.append((offset, part))
    return {
        "total": len(found),
        "matches": [
            {"id": f"{offset}.{part}", "from": window.place(offset, part)}
            for offset, part in found[-_MOST:]
        ],
    }
