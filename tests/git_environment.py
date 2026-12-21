"""Keep empty Git settings across a test's restoration of os.environ on Windows."""

import ctypes
import functools
import inspect
import os
import re
import subprocess
import sys


def _native_environment() -> dict[str, str]:
    """Snapshot what CreateProcess would inherit, including native-only changes."""
    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.GetEnvironmentStringsW.restype = ctypes.c_void_p
    kernel.FreeEnvironmentStringsW.argtypes = [ctypes.c_void_p]
    block = kernel.GetEnvironmentStringsW()
    if not block:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        result = {}
        cursor = block
        while entry := ctypes.wstring_at(cursor):
            # Drive working directories start with '='. A non-BMP character
            # occupies two Windows wide characters, even in a variable name.
            separator = entry.index("=", 1)
            result[entry[:separator]] = entry[separator + 1 :]
            cursor += len(entry.encode("utf-16-le", "surrogatepass")) + 2
        return result
    finally:
        kernel.FreeEnvironmentStringsW(block)


def _inherited() -> dict[str, str] | None:
    # patch.dict clears and repopulates os.environ. The Windows CRT treats
    # setting a variable to "" as deletion, but Python keeps the empty value.
    # Git distinguishes a reset from a malformed pair. Never infer a value
    # from a key or count, nor replace a value set outside Python.
    empty = {
        key
        for key, value in os.environ.items()
        if value == "" and re.fullmatch(r"GIT_CONFIG_VALUE_[0-9]+", key)
    }
    if not empty:
        return None
    native = _native_environment()
    missing = empty.difference(key.upper() for key in native)
    if not missing:
        return None
    native.update(dict.fromkeys(missing, ""))
    return native


def install() -> None:
    """Cover both direct test launches and those made by the code under test."""
    if sys.platform != "win32":
        return
    original = subprocess.Popen.__init__
    if getattr(original, "_keeps_empty_git_values", False):
        return
    signature = inspect.signature(original)

    @functools.wraps(original)
    def start(*args, **kwargs):
        call = signature.bind(*args, **kwargs)
        if call.arguments.get("env") is None and (environment := _inherited()) is not None:
            call.arguments["env"] = environment
            return original(*call.args, **call.kwargs)
        return original(*args, **kwargs)

    vars(start)["_keeps_empty_git_values"] = True
    subprocess.Popen.__init__ = start  # type: ignore[method-assign]
