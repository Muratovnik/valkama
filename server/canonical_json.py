"""Stable JSON for storage and hashing."""

import json


def canonical_json(value: object, *, ensure_ascii: bool = False) -> str:
    """Keep ASCII escapes where they are part of an existing digest or record."""
    return json.dumps(value, ensure_ascii=ensure_ascii, sort_keys=True, separators=(",", ":"))
