"""Addresses for Codex notifications selected by the ordinary Valkama feed."""

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from collections.abc import Iterable

    from .notify import News

PREFIX = "[Valkama "
_REFERENCE = r"[A-Z][A-Z0-9]{1,7}-[1-9][0-9]{0,18}"
_NUMBER = r"[1-9][0-9]{0,18}"
_UUID = r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}"
_QUESTIONS = {
    "question_asked": "question-asked",
    "question_answered": "question-answered",
    "question_changed": "question-changed",
    "question_declined": "question-declined",
    "question_withdrawn": "question-withdrawn",
}
_COMMENTS = {"comment": "comment", "reply": "reply", "report": "report"}
_STATE = frozenset({"status", "blocker_closed", "blocker_changed"})
_KINDS = {
    **dict.fromkeys(_QUESTIONS.values(), rf"request_id={_UUID}"),
    **dict.fromkeys(_COMMENTS.values(), rf"comment_id={_NUMBER}"),
    "request-reply": rf"comment_id={_NUMBER} request_id={_UUID}",
    "state-changed": rf"event_id={_NUMBER}",
    "item-event": rf"event_id={_NUMBER}",
}
_MESSAGE = re.compile(
    rf"\[Valkama v1 (vd1_[0-9a-f]{{32}})\] ({_REFERENCE}) (?:"
    + "|".join(f"{kind} {address}" for kind, address in _KINDS.items())
    + ")"
)


@dataclass(frozen=True)
class Notice:
    delivery_id: str
    message: str


def parse(message: str) -> Notice | None:
    match = _MESSAGE.fullmatch(message)
    if match is None:
        return None
    return Notice(match[1], message)


def from_entry(session: str, reference: str, event: dict) -> Notice | None:
    kind = event["kind"]
    record = event.get("event_id")
    if kind in _QUESTIONS and event.get("request_id") and record:
        label = _QUESTIONS[kind]
        address = f"request_id={event['request_id']}"
    elif kind in _COMMENTS and event.get("comment_id"):
        label = _COMMENTS[kind]
        address = f"comment_id={event['comment_id']}"
        if request := event.get("reply_to_request"):
            label = "request-reply"
            address += f" request_id={request}"
    elif record:
        label = "state-changed" if kind in _STATE else "item-event"
        reference = event.get("blocker", reference)
        address = f"event_id={record}"
    else:
        return None
    # Each question answer or revision is a separate written event, even when
    # the current answer returned by its request changes between wake and read.
    key = f"{session}\n{reference}\n{label}\n{address}\n{record or ''}"
    delivery_id = "vd1_" + hashlib.sha256(key.encode("utf-8")).hexdigest()[:32]
    return parse(f"[Valkama v1 {delivery_id}] {reference} {label} {address}")


def select(session: str, news: News) -> Notice | None:
    from . import notify

    _, shown = notify.notice(
        news, orchestrator=True, wake=False, characters=notify.CLIENT_CHARACTERS["codex"]
    )
    shown.reverse()
    shown.sort(key=_priority)
    for reference, _title, event in shown:
        if address := from_entry(session, reference, event):
            return address
    return None


def _priority(found: tuple[str, str, dict]) -> int:
    event = found[2]
    if event.get("asks") or event.get("answers"):
        return 0
    if event["kind"] in {"question_answered", "question_changed"}:
        return 1
    if event["kind"] in _STATE:
        return 2
    return 3


def was_shown(session: str, address: Notice, shown: Iterable[tuple[str, str, dict]]) -> bool:
    return any(from_entry(session, reference, event) == address for reference, _, event in shown)
