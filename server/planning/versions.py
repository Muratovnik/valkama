"""Which of two versions is newer, for npm, PyPI, release tags and a version on a page.

The two grammars (semver and PEP 440) agree on what a condition asks: the numbers decide,
a version before its release (`27.0.0-alpha`, `2.0rc1`, `1.0.dev3`) comes before it and is
not stable, one after it (`1.0.post1`) comes after and is. A text that is neither is no
version, and is never compared.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

_VERSION = re.compile(
    r"v?(?:(?P<epoch>\d{1,4})!)?(?P<release>\d{1,18}(?:\.\d{1,18}){0,5})(?P<rest>[0-9A-Za-z.+_-]*)",
    re.IGNORECASE | re.ASCII,
)
_POST = re.compile(r"(?:[-_.]?(?:post|rev|r)[-_.]?(\d{0,9})|-(\d{1,9}))", re.IGNORECASE | re.ASCII)
_PRE = re.compile(
    r"-[0-9A-Za-z.-]+"
    r"|[-_.]?(?:alpha|beta|preview|pre|a|b|c|rc)[-_.]?\d{0,9}(?:[-_.]?(?:post|dev)[-_.]?\d{0,9})*"
    r"|(?:[-_.]?post[-_.]?\d{0,9})?[-_.]?dev[-_.]?\d{0,9}",
    re.IGNORECASE | re.ASCII,
)


@dataclass(frozen=True, order=True)
class Version:
    """A version by what orders it: `stage` is 0 before its release, 1 from it on."""

    epoch: int
    release: tuple[int, ...]
    stage: int
    post: int

    @property
    def stable(self) -> bool:
        return self.stage == 1


def read(text: str, *, npm: bool = False) -> Version | None:
    """The version `text` names, or None when it names none. npm gives a bare `-1` after the
    numbers the meaning of a version before its release; PyPI, of one after it."""

    found = _VERSION.fullmatch(text.strip())
    if found is None:
        return None
    numbers = [int(part) for part in found["release"].split(".")]
    while len(numbers) > 1 and numbers[-1] == 0:
        numbers.pop()
    epoch, release = int(found["epoch"] or 0), tuple(numbers)
    rest = found["rest"].partition("+")[0]
    after = None if npm else _POST.fullmatch(rest)
    if not rest:
        return Version(epoch, release, 1, 0)
    if after is not None:
        return Version(epoch, release, 1, 1 + int(after[1] or after[2] or 0))
    if _PRE.fullmatch(rest) is not None:
        return Version(epoch, release, 0, 0)
    return None
