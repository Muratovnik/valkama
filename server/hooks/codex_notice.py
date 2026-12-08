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
_PHRASES = {
    "question-asked": ("New question", "Новый вопрос"),
    "question-answered": ("Question answered", "Ответ на вопрос"),
    "question-changed": ("Answer updated", "Ответ обновлён"),
    "question-declined": ("Question declined", "Вопрос отклонён"),
    "question-withdrawn": ("Question withdrawn", "Вопрос отозван"),
    "comment": ("New comment", "Новый комментарий"),
    "reply": ("New reply", "Новая реплика"),
    "report": ("New report", "Новый отчёт"),
    "request-reply": ("Reply to a question", "Реплика к вопросу"),
    "state-changed": ("Status changed", "Изменился статус"),
    "item-event": ("Work item updated", "Задача обновлена"),
}
_PROMPT = re.compile(
    "Valkama · (?:"
    + "|".join(re.escape(phrase) for phrases in _PHRASES.values() for phrase in phrases)
    + rf") · {_REFERENCE}"
)
_KINDS = {
    **dict.fromkeys(_QUESTIONS.values(), rf"request_id={_UUID}"),
    **dict.fromkeys(_COMMENTS.values(), rf"comment_id={_NUMBER}"),
    "request-reply": rf"comment_id={_NUMBER} request_id={_UUID}",
    "state-changed": rf"event_id={_NUMBER}",
    "item-event": rf"event_id={_NUMBER}",
}
_MESSAGE = re.compile(rf"\[Valkama v1 (vd1_[0-9a-f]{{32}})\] ({_REFERENCE}) ([a-z-]+) (.+)")


@dataclass(frozen=True)
class Notice:
    delivery_id: str
    message: str
    reference: str
    kind: str
    question_id: str | None = None

    def prompt(self, locale: str) -> str:
        english, russian = _PHRASES[self.kind]
        phrase = russian if locale == "ru" else english
        return f"Valkama · {phrase} · {self.reference}"


def is_prompt(message: str) -> bool:
    return _PROMPT.fullmatch(message) is not None


def parse(message: str) -> Notice | None:
    match = _MESSAGE.fullmatch(message)
    if match is None:
        return None
    delivery_id, reference, kind, address = match.groups()
    pattern = _KINDS.get(kind)
    if pattern is None or re.fullmatch(pattern, address) is None:
        return None
    question_id = address.removeprefix("request_id=") if kind == "question-asked" else None
    return Notice(delivery_id, message, reference, kind, question_id)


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


def matching_entry(
    session: str, address: Notice, entries: Iterable[tuple[str, str, dict]]
) -> dict | None:
    """The exact event behind an address, from entries already scoped to its recipient."""

    return next(
        (
            event
            for reference, _, event in entries
            if from_entry(session, reference, event) == address
        ),
        None,
    )


def was_shown(session: str, address: Notice, shown: Iterable[tuple[str, str, dict]]) -> bool:
    return matching_entry(session, address, shown) is not None
