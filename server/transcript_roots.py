"""Where the server may read session transcripts from: the `transcript_roots` setting.

Every transcript the server reads is one a row of the store names, wherever its
client said it was. When `transcript_roots` is set, `readable` answers no for a
file outside its directories, and each reader -- the archive (`transcripts`), the
usage reread (`telemetry.usage_targets`), session titles and a subagent's last
write (`planning.live_sessions`, `planning.agents`) -- leaves such a file unread.
A server on a copy of another installation's store sets it, since that store's
rows name the other installation's clients' files. Unset, nothing is bounded.

Its own module, beside rather than inside `transcripts`, because the readers in
`planning` must not import the store that `transcripts` brings with it.
"""

from __future__ import annotations

import os

from . import git_worktrees
from .hooks.normalize import normalize_path
from .ops import configuration

#: The setting that bounds where transcripts are read from.
SETTING = "transcript_roots"


def read_roots() -> tuple[str, ...]:
    """The directories transcripts may be read from, as `readable` compares them; none bounds nothing."""

    try:
        raw = configuration.configured(SETTING) or ""
    except configuration.ConfigurationError:
        # A hook copies an ending session's transcript, and a configuration file it
        # cannot read must not fail that hook: the variable still bounds, and the
        # file's fault is the doctor's to report, as before this setting.
        variable = next(
            item["environment"] for item in configuration.SETTINGS if item["key"] == SETTING
        )
        raw = os.environ.get(variable, "")
    return tuple(
        os.path.normcase(os.path.abspath(os.path.expanduser(part.strip())))
        for part in raw.split(os.pathsep)
        if part.strip()
    )


def readable(path: str, roots: tuple[str, ...] | None = None) -> bool:
    """Whether a transcript at `path` may be read: always, unless `transcript_roots` is set.

    `roots` is `read_roots()` when a caller asks about many paths at once.
    """

    bounds = read_roots() if roots is None else roots
    if not bounds:
        return True
    if not path:
        return False
    try:
        candidate = os.path.normcase(os.path.abspath(normalize_path(path)))
        for bound in bounds:
            root = os.path.normcase(bound)
            if candidate != root and not candidate.startswith(root.rstrip(os.sep) + os.sep):
                continue
            actual = git_worktrees.canonical(normalize_path(path))
            directory = git_worktrees.canonical(root)
            if actual == directory or actual.startswith(directory.rstrip(os.sep) + os.sep):
                return True
    except OSError, ValueError:
        return False
    return False
