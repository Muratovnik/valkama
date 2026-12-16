from __future__ import annotations

TYPE_CHECKING = False
if TYPE_CHECKING:
    from collections.abc import Callable


class _ScannerContext:
    """What the C scanner reads from a `json.JSONDecoder`, as plain values."""

    strict = True
    object_hook = None
    object_pairs_hook = None
    array_hook = None
    parse_float = float
    parse_int = int

    @staticmethod
    def parse_constant(name: str) -> object:
        raise ValueError(name)


_SCAN: Callable[[str, int], tuple[object, int]] | bool | None = None


def _scanner() -> Callable[[str, int], tuple[object, int]] | bool:
    """The C scanner behind `json`, without loading `json`, `re` and `enum`; or False."""

    global _SCAN  # one scanner per process, built on first use
    if _SCAN is None:
        try:
            import _json

            _SCAN = _json.make_scanner(_ScannerContext())  # type: ignore[arg-type]
        except Exception:  # noqa: BLE001 -- any interpreter without it uses `json`
            _SCAN = False
    return _SCAN


def loads(text: str) -> object:
    """One JSON value, or None when the text is not exactly one."""

    scan = _scanner()
    if isinstance(scan, bool):
        import json

        try:
            return json.loads(text)
        except ValueError:
            return None
    start = len(text) - len(text.lstrip(" \t\r\n"))
    try:
        value, end = scan(text, start)
    except Exception:  # noqa: BLE001 -- StopIteration and the decode errors alike
        return None
    return value if not text[end:].strip(" \t\r\n") else None


def quoted(text: str) -> str:
    try:
        from _json import encode_basestring_ascii
    except ImportError:
        import json

        return json.dumps(text)
    return encode_basestring_ascii(text)


def dumps(item: object, *, floats: bool = False) -> str:
    if item is None:
        return "null"
    if isinstance(item, bool):
        return "true" if item else "false"
    if isinstance(item, int) or (floats and isinstance(item, float)):
        return str(item)
    if isinstance(item, str):
        return quoted(item)
    if isinstance(item, list):
        return "[" + ",".join(dumps(entry, floats=floats) for entry in item) + "]"
    if isinstance(item, dict):
        return (
            "{"
            + ",".join(f"{quoted(str(k))}:{dumps(v, floats=floats)}" for k, v in item.items())
            + "}"
        )
    raise TypeError(f"a record holds no {type(item).__name__}")
