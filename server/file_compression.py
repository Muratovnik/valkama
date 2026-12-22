"""Compress a file in place through the file system, so every reader still sees the same file.

Windows keeps a file's data compressed behind its unchanged name, size, times and
content (`WofSetFileDataLocation` with the file provider, what `compact /C /EXE:LZX`
calls), and decompresses only the part a read asks for. The system writes the compressed
data beside the plain data and switches over when it is complete, so a process that ends
midway leaves the plain file. A write to such a file expands it again: this is for files
nobody writes any more.

The call is made here rather than through `compact.exe`, which would cost a process per
file and says why it failed only in the console's language. `ctypes` is imported at the
call, because a hook process loads the modules that reach this one.
"""

from __future__ import annotations

import functools
import os
import sys
from typing import Any

_GENERIC_READ = 0x80000000
#: Others may go on reading, writing and deleting the file while it is compressed.
_SHARE_ALL = 0x1 | 0x2 | 0x4
_OPEN_EXISTING = 3
_INVALID_FILE_SIZE = 0xFFFFFFFF
_WOF_PROVIDER_FILE = 2
_FILE_PROVIDER_COMPRESSION_LZX = 1

_ERROR_INVALID_FUNCTION = 1
_ERROR_NOT_SUPPORTED = 50
_ERROR_COMPRESSION_NOT_BENEFICIAL = 344


class UnsupportedError(OSError):
    """This system, or the volume the file is on, has no such compression."""


@functools.cache
def _libraries() -> tuple[Any, Any]:
    """kernel32 and wofutil with the signatures this module calls them by. Windows only."""

    import ctypes
    from ctypes import wintypes

    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel32.CreateFileW.argtypes = (
        wintypes.LPCWSTR,
        wintypes.DWORD,
        wintypes.DWORD,
        ctypes.c_void_p,
        wintypes.DWORD,
        wintypes.DWORD,
        wintypes.HANDLE,
    )
    kernel32.CreateFileW.restype = wintypes.HANDLE
    kernel32.CloseHandle.argtypes = (wintypes.HANDLE,)
    kernel32.GetCompressedFileSizeW.argtypes = (wintypes.LPCWSTR, ctypes.c_void_p)
    kernel32.GetCompressedFileSizeW.restype = wintypes.DWORD
    try:
        wofutil = ctypes.WinDLL("wofutil")
    except OSError:
        return kernel32, None
    wofutil.WofSetFileDataLocation.argtypes = (
        wintypes.HANDLE,
        wintypes.ULONG,
        ctypes.c_void_p,
        wintypes.ULONG,
    )
    wofutil.WofSetFileDataLocation.restype = ctypes.c_long
    return kernel32, wofutil


def available() -> bool:
    """Whether this system can compress at all; a volume may still refuse."""

    return sys.platform == "win32" and _libraries()[1] is not None


def compress(path: str) -> bool:
    """Compress the file in place; False when it would take no less room, and is left plain.

    Raises `UnsupportedError` when nothing on that volume can be compressed, and another
    `OSError` when this file cannot be now. The file is whole and unchanged either way.
    """

    if not available():
        raise UnsupportedError(_ERROR_NOT_SUPPORTED, "no file compression on this system", path)
    import ctypes
    from ctypes import wintypes

    class CompressionInfo(ctypes.Structure):
        # WOF_FILE_COMPRESSION_INFO_V1, field for field.
        _fields_ = (("Algorithm", wintypes.ULONG), ("Flags", wintypes.ULONG))

    kernel32, wofutil = _libraries()
    handle = kernel32.CreateFileW(path, _GENERIC_READ, _SHARE_ALL, None, _OPEN_EXISTING, 0, None)
    if handle == wintypes.HANDLE(-1).value:
        raise _error(ctypes.get_last_error(), path)
    try:
        info = CompressionInfo(Algorithm=_FILE_PROVIDER_COMPRESSION_LZX)
        result = wofutil.WofSetFileDataLocation(
            handle, _WOF_PROVIDER_FILE, ctypes.byref(info), ctypes.sizeof(info)
        )
    finally:
        kernel32.CloseHandle(handle)
    if result >= 0:
        return True
    # An HRESULT made from a Windows error keeps its code in the low 16 bits.
    code = result & 0xFFFF
    if code == _ERROR_COMPRESSION_NOT_BENEFICIAL:
        return False
    raise _error(code, path)


def size_on_disk(path: str) -> int:
    """The bytes the file's data takes: below its size when the file system compressed it.

    Outside Windows this is the file's size, since nothing here compresses it there.
    """

    if sys.platform != "win32":
        return os.stat(path).st_size
    import ctypes
    from ctypes import wintypes

    kernel32, _wofutil = _libraries()
    high = wintypes.DWORD()
    ctypes.set_last_error(0)
    low = kernel32.GetCompressedFileSizeW(path, ctypes.byref(high))
    if low == _INVALID_FILE_SIZE and (code := ctypes.get_last_error()):
        raise _error(code, path)
    return (high.value << 32) | low


def _error(code: int, path: str) -> OSError:
    import ctypes

    message = ctypes.FormatError(code).strip()
    if code in (_ERROR_INVALID_FUNCTION, _ERROR_NOT_SUPPORTED):
        return UnsupportedError(code, message, path)
    return OSError(None, message, path, code)
