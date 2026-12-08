"""A local SQLite file as the URI that opens exactly that file.

SQLite reads `?` in a URI as the start of its parameters, `#` as its fragment and
`%` as an escape, so a path put into a URI as it stands names another file once
it holds one of them: the parameters after a `#` are lost with it, and SQLite
then creates the file it was never asked for. Every path is therefore quoted
here, byte by byte, as `urllib.parse.quote(path, safe="/:")` would quote it.

`pathlib.Path.as_uri` quotes the same way but needs an absolute path and imports
`urllib`, and the hooks open the store through this module on every refresh of a
client's status line, where that import costs a measurable share of the budget.
So this module imports `os` alone.
"""

from __future__ import annotations

import os

#: What a path keeps unquoted in a URI: `urllib.parse.quote(path, safe="/:")`.
_UNQUOTED = frozenset(b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_.-~/:")


def file_uri(path: str, mode: str, *, immutable: bool = False) -> str:
    """The file at `path` as an SQLite URI opened in `mode` (`ro`, `rw`, ...).

    A relative `path` is taken from the working directory. `immutable` reads a file
    nothing holds open as one that cannot change; the caller answers for that.
    """

    absolute = os.path.abspath(path).replace(os.sep, "/")
    if not absolute.startswith("/"):
        absolute = "/" + absolute
    quoted = "".join(
        chr(byte) if byte in _UNQUOTED else f"%{byte:02X}" for byte in absolute.encode("utf-8")
    )
    return f"file://{quoted}?mode={mode}" + ("&immutable=1" if immutable else "")
