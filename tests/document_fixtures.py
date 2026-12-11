"""Give the temporary test directory a Windows drive during syntax checks."""

from __future__ import annotations

import os
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from unittest import mock

from server import documents


@contextmanager
def document_drive(root: Path) -> Iterator[None]:
    """Translate only the fixture tree. Validate paths before real disk checks."""

    if os.name == "nt":
        yield
        return
    written = documents._written_form
    directory = str(root)

    def on_drive(raw: str) -> tuple[bool, str] | None:
        path = raw.replace("\\", "/")
        if path == directory or path.startswith(directory + "/"):
            raw = "T:" + raw
        form = written(raw)
        if form and form[1].startswith("T:" + directory + "/"):
            return form[0], form[1][2:]
        return form

    with mock.patch.object(documents, "_written_form", on_drive):
        yield
