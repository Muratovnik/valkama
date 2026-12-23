"""What of a web source's text can name a file it reads, and what only tells a reader about one.

`tests/record_chain.py` takes a file a web source names for one it reads. A comment and a
sentence shown to a person name files as well: a document named in a translated hint made every
edit of it an input of the web's tests and its build. `readable` takes out of a text the
mentions nothing can open, and leaves everything else:

- a comment that begins its line, unless a tool may take a path from it: a triple-slash or
  `#` directive, a type's `import(...)`, or an `@` tag that is not one of prose (`PROSE_TAGS`)
  nor the start of a package's name in backticks. A comment after code on its line stays;
- a quoted string, or strings joined with `+`, that is a sentence: four plain words in a row
  with a word among them that commands do not have, or a Cyrillic one. A string that is a path
  whole stays, and so does a command. A string holding a quote mark stays too, since the marks
  may have been paired wrongly;
- the strings of `PATH_SAMPLES`, data for the parser that recognizes a path in a text.

An unclosed comment or string matches none of these, so its text stays and names what it names.
"""

from __future__ import annotations

import re
from pathlib import PurePosixPath

#: The fixtures whose every string is a sample for a parser. `tests/test_web_mentions.py` holds
#: each source that names one to opening no file but it.
PATH_SAMPLES = frozenset({"web/tests/fixtures/document-path-samples.json"})
#: The tags of a comment that speak to a reader; a tool may read any other.
PROSE_TAGS = ("default", "deprecated", "example", "link", "param", "remarks", "returns", "see")

_SCRIPTS = frozenset({".ts", ".mts", ".js", ".mjs", ".vue"})
_MARKUP = frozenset({".html", ".svg", ".vue"})
_LINE_COMMENTS = re.compile(r"^[ \t]*//[^\n]*", re.MULTILINE)
#: A block comment that begins its line, each further line beginning with `*`: a line that does
#: not may be code after a `/*` that opened no comment.
_BLOCK_COMMENT = re.compile(
    r"^[ \t]*/\*(?:(?!\*/)[^\n])*(?:\n[ \t]*\*(?!/)(?:(?!\*/)[^\n])*)*(?:\n[ \t]*)?\*/",
    re.MULTILINE,
)
_MARKUP_COMMENT = re.compile(r"^[ \t]*<!--.*?-->", re.MULTILINE | re.DOTALL)
#: In a stylesheet a string is taken first, so that a `/*` inside one opens no comment.
_STYLE = re.compile(r"\"(?:[^\"\\\n]|\\.)*\"|'(?:[^'\\\n]|\\.)*'|(/\*.*?\*/)", re.DOTALL)
_IGNORE_COMMENT = re.compile(r"^#[^\n]*", re.MULTILINE)
_DIRECTIVE = re.compile(
    rf"^\s*(?://|/\*|<!--)[/#]|\bimport\(|(?<!`)@(?!(?:{'|'.join(PROSE_TAGS)})\b)"
)

_JSON_STRING = re.compile(r'"((?:[^"\\\n]|\\.)*)"')
_QUOTED = r"""(?:'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\\n]|\\.)*`)"""
_STRINGS = re.compile(rf"{_QUOTED}(?:\s*\+\s*{_QUOTED})*")
_PIECE = re.compile(_QUOTED)
_MARK = re.compile(r"(?<!\w)['\"`]|['\"`](?!\w)|[\"`]")
_WORD = r"[^\W\d_]+(?:'[^\W\d_]+)?"
_PLAIN_WORDS = re.compile(rf"(?<![\w./\\$-]){_WORD}(?:[,:;]? {_WORD}){{3,}}")
#: A word that a sentence has and a command, whose words are programs and arguments, does not.
_TOLD = re.compile(
    r"\b(?:the|its|is|are|was|no|not|and|or|that|this|through|against|without|because)\b"
    r"|[\u0400-\u04ff]",
    re.IGNORECASE,
)


def readable(path: str, text: str) -> str:
    """`text` of the web source at `path` without the mentions of files that nothing opens."""

    if path in PATH_SAMPLES:
        return ""
    pure = PurePosixPath(path)
    if pure.suffix == ".json":
        return _JSON_STRING.sub(lambda found: '""' if _told(found[1]) else found[0], text)
    if pure.name.endswith("ignore"):
        return _IGNORE_COMMENT.sub("", text)
    if pure.suffix == ".css":
        return _STYLE.sub(lambda found: _uncommented(found) if found[1] else found[0], text)
    if pure.suffix in _MARKUP:
        text = _MARKUP_COMMENT.sub(_uncommented, text)
    if pure.suffix in _SCRIPTS:
        text = _LINE_COMMENTS.sub(_uncommented, _BLOCK_COMMENT.sub(_uncommented, text))
        text = _STRINGS.sub(_untold, text)
    return text


def _uncommented(found: re.Match[str]) -> str:
    return found[0] if _DIRECTIVE.search(found[0]) else ""


def _untold(found: re.Match[str]) -> str:
    """The strings `found` joins, those of a sentence emptied but for one with no space in it."""

    if " " not in found[0] or ("." not in found[0] and "/" not in found[0]):
        return found[0]
    pieces = [piece[1:-1] for piece in _PIECE.findall(found[0])]
    if any(_MARK.search(piece) for piece in pieces) or not _told("".join(pieces)):
        return found[0]
    return _PIECE.sub(lambda piece: "''" if " " in piece[0] else piece[0], found[0])


def _told(string: str) -> bool:
    return any(_TOLD.search(run[0]) for run in _PLAIN_WORDS.finditer(string))
