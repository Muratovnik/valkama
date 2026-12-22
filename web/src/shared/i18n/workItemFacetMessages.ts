/**
 * What a work item's facets say, wherever a surface prints them.
 *
 * Readiness has one label everywhere. It had three: «Готово к работе» in the
 * queue, which also reads as "done", «можно брать» on a tile and «Можно брать
 * сейчас» on the graph. An open blocker is «Ждёт MAIN-12», which names what it
 * waits on; the tile used to say «заблокировано», the word the queue used for
 * a state category, so one word meant two predicates.
 */
export const workItemFacetMessages = {
  en: {
    facet: {
      ready: 'Workable',
      held: 'Has an assignee',
      asked: 'Waiting for my answer',
      // A card of the space's triage stack no review has marked, as «time to triage» counts it.
      triage: 'Awaiting triage',
      // An open task nobody holds whose outcome is written: the mark and the filter, then the hint.
      summarized: 'Has an outcome',
      outcome:
        'The task is open, but its outcome is already written: the work may be done. Read “Task outcome” on its card first',
      elsewhere: 'From another space',
      notElsewhere: 'Not from another space',
      heldBy: 'Held by {holder}',
      heldStale: 'Held by {holder} — the claim is stale',
      heldWorking: 'Held by {holder} · work detected on this card',
      heldElsewhere: 'Held by {holder} · session active, no work detected on this card',
      heldAsking: 'Held by {holder} · permission or an answer requested on this card',
      waitReason: {
        permission: 'Held by {holder} · permission requested',
        question: 'Held by {holder} · answer requested',
        quota: 'Held by {holder} · waiting to continue after a quota limit',
        unknown: 'Held by {holder} · input needed, reason unknown',
      },
      heldWaiting: 'Held by {holder} — no work detected',
      heldQuiet: 'Held by {holder} — no session activity for over a day',
      waiting: 'Waiting on {reference}',
      // An executor's sign, named by its client wherever it stands: a tile, a card's holder.
      client: {
        claude: 'Claude Code',
        codex: 'Codex',
        other: 'Another client',
      },
      steps: '{done}/{total}',
      progress: 'Conditions met: {fraction}',
      moreLabels: '{count} more label | {count} more labels',
      lessLabels: 'Show fewer',
      filterAdd: 'Filter: {facet} {value}',
      filterRemove: 'Remove from filter: {facet} {value}',
      name: {
        kind: 'kind',
        priority: 'priority',
        labels: 'label',
      },
    },
    category: {
      triage: 'Triage',
      deferred: 'Deferred',
      ready: 'Ready',
      active: 'In progress',
      review: 'Review',
      completed: 'Done',
      blocked: 'Blocked',
      cancelled: 'Cancelled',
    },
    // What an accepted open goal or stage derives from the work under it.
    containerState: {
      not_started: 'Not started',
      in_progress: 'In progress',
      awaiting_confirmation: 'Awaiting confirmation',
    },
    // The standard workflow's states by key, in the words of their categories.
    stateName: {
      triage: 'Triage',
      deferred: 'Deferred',
      ready: 'Ready',
      dev: 'In progress',
      review: 'Review',
      done: 'Done',
      blocked: 'Blocked',
      cancelled: 'Cancelled',
    },
  },
  ru: {
    facet: {
      ready: 'Можно брать',
      held: 'Есть исполнитель',
      asked: 'Ждёт моего ответа',
      triage: 'Ждёт разбора',
      summarized: 'Есть итог',
      outcome:
        'Задача открыта, но итог уже записан: возможно, работа сделана. Сначала прочитайте «Итог задачи» в карточке',
      elsewhere: 'Из другого пространства',
      notElsewhere: 'Не из другого пространства',
      heldBy: 'Держит {holder}',
      heldStale: 'Держит {holder} — захват устарел',
      heldWorking: 'Держит {holder} · по задаче идёт работа',
      heldElsewhere: 'Держит {holder} · сессия активна, по этой задаче нет признаков работы',
      heldAsking: 'Держит {holder} · по задаче нужно разрешение или ответ',
      waitReason: {
        permission: 'Держит {holder} · требуется разрешение',
        question: 'Держит {holder} · нужен ответ',
        quota: 'Держит {holder} · требуется продолжить после лимита',
        unknown: 'Держит {holder} · нужен человек, причина неизвестна',
      },
      heldWaiting: 'Держит {holder} — нет признаков работы',
      heldQuiet: 'Держит {holder} — от сессии больше суток нет сигналов',
      waiting: 'Ждёт {reference}',
      client: {
        claude: 'Claude Code',
        codex: 'Codex',
        other: 'Другой клиент',
      },
      steps: '{done}/{total}',
      progress: 'Выполнено условий: {fraction}',
      moreLabels: 'Ещё {count} метка | Ещё {count} метки | Ещё {count} меток',
      lessLabels: 'Свернуть',
      filterAdd: 'Фильтр: {facet} {value}',
      filterRemove: 'Убрать из фильтра: {facet} {value}',
      name: {
        kind: 'тип',
        priority: 'приоритет',
        labels: 'метка',
      },
    },
    category: {
      triage: 'Не разобрано',
      deferred: 'Отложено',
      ready: 'Готово к работе',
      active: 'В работе',
      review: 'Проверка',
      completed: 'Выполнено',
      blocked: 'Заблокировано',
      cancelled: 'Отменено',
    },
    containerState: {
      not_started: 'Не начато',
      in_progress: 'В работе',
      awaiting_confirmation: 'Ждёт подтверждения',
    },
    stateName: {
      triage: 'Не разобрано',
      deferred: 'Отложено',
      ready: 'Готово к работе',
      dev: 'В работе',
      review: 'Проверка',
      done: 'Выполнено',
      blocked: 'Заблокировано',
      cancelled: 'Отменено',
    },
  },
} as const
