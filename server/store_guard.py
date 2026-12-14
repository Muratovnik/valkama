"""The test runner's store exclusion, also used by hooks that cannot import store."""

from __future__ import annotations

import os

TYPE_CHECKING = False
if TYPE_CHECKING:
    from collections.abc import Mapping

PROTECTED_PATH_ENV = "VALKAMA_PROTECTED_STORE"


def is_protected(path: str, environ: Mapping[str, str] | None = None) -> bool:
    """Compare names before creation and file identities for existing hard links."""

    source = os.environ if environ is None else environ
    guards = (source.get(PROTECTED_PATH_ENV), source.get("VALKAMA_TEST_PROFILE_STORE"))
    return any(_same(path, protected) for protected in guards if protected)


def _same(path: str, protected: str) -> bool:
    if os.path.realpath(path).lower() == os.path.realpath(protected).lower():
        return True
    try:
        return os.path.samefile(path, protected)
    except FileNotFoundError:
        return False


def check(path: str) -> None:
    if is_protected(path):
        raise RuntimeError(
            "this process may not open the canonical store; point VALKAMA_DB at a"
            f" temporary file. Refused {path}."
        )
