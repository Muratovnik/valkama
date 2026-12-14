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
    if not any(guards):
        return False
    # Resolve each name once per decision. Keep file identity checks for hard links.
    name = os.path.realpath(path).lower()
    for protected in dict.fromkeys(guards):
        if not protected:
            continue
        if name == os.path.realpath(protected).lower():
            return True
        try:
            if os.path.samefile(path, protected):
                return True
        except FileNotFoundError:
            continue
    return False


def check(path: str) -> None:
    if is_protected(path):
        raise RuntimeError(
            "this process may not open the canonical store; point VALKAMA_DB at a"
            f" temporary file. Refused {path}."
        )
