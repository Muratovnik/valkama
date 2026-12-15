"""Synthetic Planning and quota data for the disposable browser server."""

from __future__ import annotations

import sqlite3
import sys
from contextlib import closing
from datetime import UTC, datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from server import store
from server.planning import requests, service
from server.quota import names, samples

SPACE = "DEMO"
ORGANIZATION = "demo-organization"
ACTOR = "fixture"
LONG_TITLE = (
    "Согласовать воспроизводимую проверку карточки: длинные имена, "
    "несколько веток обсуждения и подробное описание"
)


def _planning(conn: sqlite3.Connection) -> str:
    service.create_planning_space(conn, name="Браузерный стенд", key=SPACE)
    goal = service.create_work_item(
        conn, space=SPACE, title="Проверка представлений", kind="goal", acceptance="assignment"
    )
    stage = service.create_work_item(
        conn, space=SPACE, title="Карточки и обсуждения", kind="stage", parent=goal["reference"]
    )
    parent = stage["reference"]
    feature = service.create_work_item(conn, space=SPACE, title=LONG_TITLE, parent=parent)
    service.create_work_item(
        conn, space=SPACE, title="Поправить узкую карточку", kind="bug", parent=parent
    )
    service.create_work_item(
        conn, space=SPACE, title="Выверить отступ возле подписи", kind="improvement", parent=parent
    )
    service.create_work_item(conn, space=SPACE, title="Проверить предложение", state="triage")
    for state, title in (
        ("deferred", "Вернуться к демонстрации позже"),
        ("dev", "Проверить работу в процессе"),
        ("blocked", "Дождаться выбранных данных"),
        ("review", "Проверить результат"),
        ("done", "Закончить проверку ширины"),
        ("cancelled", "Снять повторный замер"),
    ):
        active = service.create_work_item(
            conn, space=SPACE, title=title, parent=parent, state="dev", claimed=True, author=ACTOR
        )
        reference = active["reference"]
        if state == "dev":
            continue
        if state == "deferred":
            service.defer_work_item(
                conn, reference, until="2099-01-01", reason="Срок для проверки браузера"
            )
            continue
        service.set_summary(
            conn, reference, {"done": "Сценарий стенда подготовлен.", "next": "Сверить экран."}
        )
        service.transition_work_item(
            conn,
            reference,
            state,
            force=True,
            reason="Состояние для проверки браузера",
            to_check="Открыть карточку и прочитать итог." if state == "review" else None,
            author=ACTOR,
        )
    return str(feature["reference"])


def _discussion(conn: sqlite3.Connection, reference: str) -> None:
    for title in ("Раскладка карточки", "Порядок клавиатурного обхода"):
        root = service.comment_work_item(conn, reference, f"{title}. {LONG_TITLE}.", author=ACTOR)
        for reply in ("Первое наблюдение по сценарию.", "Подтверждаю на другой ширине."):
            service.comment_work_item(
                conn, reference, reply, reply_to=root["comment_id"], author=ACTOR
            )
    fields = [
        {
            "id": "layout",
            "label": "Вариант расположения",
            "type": "choice",
            "required": True,
            "options": [
                {"id": "compact", "label": "Компактно", "recommended": True},
                {"id": "wide", "label": "Широко"},
            ],
        }
    ]
    for kind in ("question", "decision"):
        for status, label in (
            ("pending", "Ждёт ответа"),
            ("answered", "Ответ получен"),
            ("declined", "Отклонён"),
            ("expired", "Отозван"),
        ):
            request = requests.create(
                conn,
                reference,
                kind=kind,
                prompt=f"{label}. Где должна стоять подпись возле длинного имени?",
                fields=fields,
                author=ACTOR,
            )
            if status != "pending":
                requests.resolve(
                    conn,
                    request["request_id"],
                    status=status,
                    expected_revision=request["revision"],
                    answers={"layout": "compact"} if status == "answered" else None,
                    author=ACTOR,
                )


def seed(database: Path) -> None:
    if database.exists():
        raise FileExistsError("browser fixture needs a new store")
    with closing(store.connect(str(database))) as conn:
        _discussion(conn, _planning(conn))
        account = "00000000-0000-4000-8000-000000000001"
        now = datetime.now(UTC)
        resets = (now + timedelta(days=4)).isoformat()
        windows = (samples.Window("week", 27, resets),)
        samples.record(
            conn,
            samples.Reading(
                "poll",
                now.isoformat(),
                windows,
                samples.seat_of(windows),
                organization=ORGANIZATION,
                account_uuid=account,
                plan="Team",
            ),
        )
        names.write(conn, {"names": {f"{ORGANIZATION}/{account}": "Учётная запись стенда"}})


if __name__ == "__main__":
    seed(Path(sys.argv[1]))
