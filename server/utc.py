"""UTC store formats. Keep each column's precision fixed for SQLite text order."""

from datetime import UTC, datetime

from . import utc_time

# Keep offsets and missing zones visible to callers that validate input.
parse = datetime.fromisoformat


def now() -> datetime:
    return datetime.now(UTC)


def as_utc(value: datetime) -> datetime:
    """Client journals can omit the zone. Never interpret them in host time."""

    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def parse_seconds(text: str) -> datetime:
    """Strict whole-second input for the lease and liveness clocks."""

    return datetime.strptime(text, utc_time.SECONDS).replace(tzinfo=UTC)


def seconds(value: datetime) -> str:
    return as_utc(value).isoformat(timespec="seconds").replace("+00:00", "Z")


def milliseconds(value: datetime) -> str:
    return as_utc(value).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def microseconds(value: datetime) -> str:
    return as_utc(value).isoformat(timespec="microseconds").replace("+00:00", "Z")


def auto(value: datetime) -> str:
    """Metadata with a fractional part only when nonzero."""

    return as_utc(value).isoformat().replace("+00:00", "Z")
