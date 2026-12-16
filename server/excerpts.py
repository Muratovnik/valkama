"""The stretch of a text around what a search found in it, the one way every search cuts it.

A search answers with a line of the text that matched rather than the whole of it:
a work item's comment, question or field, a Markdown document of the knowledge
folder. The window is counted in characters, which lands mid-word at both ends; a
page of such lines reads like corrupted text, and a reader cannot tell a bad cut
from a bad document. So a side that was cut drops the word the cut broke, unless
that word is all the side holds, and an ellipsis stands where the text goes on.
"""

from __future__ import annotations

import re

#: What stands where a window cut the text.
CUT = "…"

_SPACE = re.compile(r"\s+")


def _one_line(text: str) -> str:
    return _SPACE.sub(" ", text)


def window(
    text: str, start: int, end: int, *, width: int, lead: int | None = None
) -> tuple[str, str, str]:
    """`text` around `text[start:end]`, as what stands before it, it, and what follows.

    One line: every run of whitespace reads as one space, each part apart, so a hit
    found in the text as written stays whole. At most `width` characters in all,
    marks included, and at most `lead` of them before the hit, a quarter of `width`
    when not given. A text that fits is returned whole. A hit longer than the room
    is cut itself, and then nothing follows it but the mark.
    """

    before = _one_line(text[:start])
    hit = _one_line(text[start:end])
    after = _one_line(text[end:])
    if len(before) + len(hit) + len(after) <= width:
        return before, hit, after
    room = width // 4 if lead is None else lead
    if len(before) > room:
        cut = len(before) - max(0, room - len(CUT))
        kept = before[cut:]
        if before[cut - 1] != " " and " " in kept:
            kept = kept[kept.index(" ") + 1 :]
        before = CUT + kept
    room = width - len(before) - len(hit)
    if room < len(CUT):
        return before, hit[: max(0, width - len(before) - len(CUT))], CUT
    if len(after) > room:
        kept = after[: room - len(CUT)]
        if after[len(kept)] != " " and " " in kept.lstrip():
            kept = kept[: kept.rindex(" ")]
        after = kept.rstrip() + CUT
    return before, hit, after


__all__ = ["CUT", "window"]
