"""How a boundary reads one value out of a parsed query string.

Three modules wrote this rule out separately -- Planning, Executions and Memory
-- and by the time anyone compared them they said three different things. Two
treated `?scope=` as a value and one treated it as absent, so the same request
was a refusal on one boundary and a lookup for the empty string on another. The
rule lives here now, and each boundary supplies only its own refusal.

A repeated parameter is refused rather than resolved. `?state=dev&state=done`
has no honest reading: taking the first silently answers a question nobody
asked, and answering both would mean a filter the caller did not write.

A blank value is absent, which is the stricter of the two readings the copies
had. `?scope=` names no scope; accepting it as one turns a typo into a lookup
for something that cannot exist.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping

from .planning import model

#: Each boundary raises its own error type, and all take the same three
#: arguments, so the refusal is passed in rather than translated afterwards.
Refusal = Callable[[int, str, str], Exception]


def first(parameters: Mapping[str, list[str]], name: str, *, error: Refusal) -> str | None:
    """The one value given for this name, or None if none was."""

    values = [value for value in parameters.get(name) or [] if value != ""]
    if not values:
        return None
    if len(values) != 1:
        raise error(400, "invalid_request", f"{name} must occur at most once")
    return values[0]


def required(parameters: Mapping[str, list[str]], name: str, *, error: Refusal) -> str:
    """The one value given for this name, or a refusal naming what is missing."""

    value = first(parameters, name, error=error)
    if value is None:
        raise error(400, "invalid_request", f"{name} is required")
    return value


class HttpError(Exception):
    """A refusal with the status the surface should report.

    `detail` is carried beside the code and the message in the error body, for
    a refusal that has more to say than one sentence: which step of a batch.
    """

    def __init__(
        self, status: int, code: str, message: str, detail: Mapping[str, object] | None = None
    ) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.detail = dict(detail or {})

    def response(self) -> tuple[int, dict]:
        return self.status, {"error": {"code": self.code, "message": self.message, **self.detail}}

    @classmethod
    def first(cls, parameters: Mapping[str, list[str]], name: str) -> str | None:
        return first(parameters, name, error=cls)

    @classmethod
    def required(cls, parameters: Mapping[str, list[str]], name: str) -> str:
        return required(parameters, name, error=cls)

    @classmethod
    def limit(cls, parameters: Mapping[str, list[str]], default: int) -> int:
        value = cls.first(parameters, "limit")
        if value is None:
            return default
        try:
            number = int(value, 10)
        except ValueError as error:
            raise cls(400, "invalid_request", "limit must be an integer") from error
        if abs(number) > model.MAX_COUNT:
            raise cls(400, "invalid_request", "limit must be an integer")
        return number

    @classmethod
    def text(cls, payload: Mapping[str, object], name: str, *, nonblank: bool = False) -> str:
        value = payload.get(name)
        if name not in payload or (nonblank and (not isinstance(value, str) or not value.strip())):
            raise cls(400, "invalid_request", f"{name} is required")
        if not isinstance(value, str):
            raise cls(400, "invalid_request", f"{name} must be a string")
        return value.strip() if nonblank else value
