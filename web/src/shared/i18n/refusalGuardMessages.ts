/**
 * Why a write on an item was refused, a sentence for each guard the server names in its
 * refusal (`refusalWords.ts`). `checks`, `settled`, `closed` and `awaited_closed` say something
 * else under another guard's name: recorded checks to run again, an override nothing needs now,
 * an item closed meanwhile, and work put off until an item that has closed. The last four word
 * refusals told by their phrase (`REFUSED_PHRASES`).
 */
export const refusalGuardMessages = {
  en: {
    summary: 'There is no closing summary: write what was done.',
    checklist: 'Some conditions are still open.',
    checks: 'The recorded checks of the conditions must be run again or skipped with a reason.',
    previous_holder: 'A former holder ticked some conditions: tick them again to confirm them.',
    executor: 'Nobody has taken the work yet: take it yourself, or an agent will take it.',
    blocker: 'Moving to Blocked requires an external reason.',
    transition: 'The workflow has no such transition.',
    settled: 'Nothing holds this move any more. Try it again.',
    closed: 'It is closed already.',
    children: 'Work under it is still open: close it, cancel it or move it out first.',
    goal_or_stage: 'A goal or a stage never stands in this state: the tasks under it are worked.',
    container_state: 'A goal or a stage cannot be moved to this state.',
    deferred: 'Work is put off with “Put off…”, which asks when it comes back.',
    awaited_closed: 'The task it would wait for is closed already: choose an open one or a day.',
    acceptance: 'The work is not accepted yet.',
    review_question: 'Review requires what the owner should check.',
    cycle: 'The chosen goal or stage stands under this work: choose another one.',
    closed_first: 'The work is closed: reopen it first.',
    in_review: 'The work is in review: answer the review first.',
    holds_work: 'There is work inside: move it out first.',
  },
  ru: {
    summary: 'Нет итога работы: напишите, что сделано.',
    checklist: 'Есть невыполненные условия.',
    checks: 'Проверки условий нужно запустить заново или указать, почему они пропущены.',
    previous_holder:
      'Часть условий отметил прежний исполнитель: отметьте их ещё раз, чтобы подтвердить.',
    executor: 'У работы нет исполнителя: возьмите её на себя, или её возьмёт агент.',
    blocker: 'Для перехода в блокировку нужна внешняя причина.',
    transition: 'Процесс не допускает такой переход.',
    settled: 'Переводу больше ничего не мешает. Повторите его.',
    closed: 'Это уже закрыто.',
    children: 'Внутри есть открытая работа: сначала закройте, отмените или вынесите её.',
    goal_or_stage: 'Цель или этап не бывает в этом состоянии: в работу берут задачи внутри.',
    container_state: 'Цель или этап нельзя перевести в это состояние.',
    deferred: 'Чтобы отложить работу, выберите «Отложить…» и укажите, когда она вернётся.',
    awaited_closed: 'Задача, которую нужно ждать, уже закрыта: выберите открытую или день.',
    acceptance: 'Работа ещё не принята.',
    review_question: 'Для проверки нужно указать, что должен проверить владелец.',
    cycle: 'Выбранная цель или этап стоит внутри этой работы: выберите другую.',
    closed_first: 'Работа закрыта: сначала откройте её снова.',
    in_review: 'Работа на проверке: сначала ответьте на проверку.',
    holds_work: 'Внутри есть работа: сначала вынесите её.',
  },
} as const
