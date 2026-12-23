import json
from collections.abc import Iterable, Mapping

PROTOCOL_VERSION_KEY = "io.modelcontextprotocol/protocolVersion"
# Where a request of the modern revision names its client, as `initialize` once did.
CLIENT_INFO_KEY = "io.modelcontextprotocol/clientInfo"
# Reserved by the specification for a request naming a version not served.
UNSUPPORTED_PROTOCOL_VERSION = -32022


def frame(raw: bytes) -> dict | None:
    """A line as a JSON-RPC message, or None when it is not one.

    Read the way the server reads a line: bytes, decoded by the JSON parser, and
    a frame that is not an object is not a message.
    """

    if not raw.strip():
        return None
    try:
        message = json.loads(raw)
    except ValueError, RecursionError:
        return None
    return message if isinstance(message, dict) else None


def encode(message: Mapping[str, object]) -> bytes:
    # bytes, not text: Windows text stdout would turn \n into \r\n
    return (json.dumps(message, ensure_ascii=False) + "\n").encode("utf-8")


def unsupported_version(
    msg_id: object, requested: object, supported: Iterable[str]
) -> dict[str, object]:
    """The one refusal a client can act on: what it asked for, and what exists."""

    return {
        "jsonrpc": "2.0",
        "id": msg_id,
        "error": {
            "code": UNSUPPORTED_PROTOCOL_VERSION,
            "message": "Unsupported protocol version",
            "data": {"supported": list(supported), "requested": requested},
        },
    }
