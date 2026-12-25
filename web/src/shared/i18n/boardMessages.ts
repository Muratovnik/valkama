/**
 * What the board says of itself: its columns and lanes, the order of work in them, a
 * column folded to its count, and why a tile the take-next queue would not give is held
 * back.
 *
 * A held-back tile ends its first line with a sign and a word for the reason, as a blocked
 * tile names its blocker; the word is short, the whole sentence its name and hover text.
 * The words follow the server's codes (`withheld`) one by one: a goal or stage over the
 * task may be either, so the words say «выше», over it, rather than naming one of them.
 */
export const boardMessages = {
  en: {
    outsideMatches: 'Other matches outside columns ({count})',
    onlyOutside: 'All matches are outside the columns',
    revealCard: 'To the match · {state}',
    // Whether somebody works on a task at work, and what it waits for when nobody does
    // (`work` of the read): the lower part of its column, and the line that says why.
    work: {
      waiting: 'Waiting',
      waitingGroup: 'Waiting · {count}',
      waitingBeside: '{count} waiting',
      yourAnswer: 'for your answer: {count}',
      nobody: 'Nobody is working now',
      unplaced: '+{count} without a task',
      unplacedWhole: '{count} more agent, task not named | {count} more agents, task not named',
      waits: {
        question: 'Waiting for your answer',
        blocked: 'Waiting on {items}',
        blockedMore: 'Waiting on {items} and {count} more',
        blockedUnnamed: 'Waiting on another task',
        watch: 'Waiting for a condition: {condition}',
        watchMore: 'Waiting for a condition: {condition}, and {count} more',
        watchUnnamed: 'Waiting for a condition',
        unmerged: '{count} commit not on the main branch | {count} commits not on the main branch',
        merged: 'Code merged, task not closed',
        not_started: 'Taken, not started',
        idle: 'No work for {time}',
      },
    },
    columnEmpty: 'Nothing here',
    columnFold: {
      fold: 'Fold {state}',
      unfold: 'Unfold {state}',
    },
    lanes: {
      counts: '{closed} of {total} closed',
      fold: 'Fold {lane}',
      unfold: 'Unfold {lane}',
      openGoal: 'Open {reference}',
      openPart: 'Open {reference} · {title}',
      showChain: 'Show the chain of {reference} on the board',
      empty: 'Nothing under it yet.',
      inState: '{count} in {state}',
      offLeft: 'To the left:',
      offRight: 'To the right:',
    },
    order: {
      hint: 'Arrow keys move focus between work items.',
      moved: '{reference} moved: {position} of {total} in {state}',
      movedToState: '{reference} moved to {state}',
    },
    withheld: {
      held: 'No agent will take it from the queue: it or one of its conditions is being worked on',
      waits: 'No agent will take it from the queue: unfinished work blocks it',
      question: 'No agent will take it from the queue: it waits for your answer',
      watch: 'No agent will take it from the queue: it waits for a condition its last holder set',
      no_start:
        'No agent will take it from the queue: its workflow leads nowhere into work from here',
      ancestor_triage: 'No agent will take it from the queue: a goal or stage over it is in triage',
      ancestor_deferred: 'No agent will take it from the queue: a goal or stage over it is put off',
      ancestor_start_on_word:
        'No agent will take it from the queue: a goal or stage over it waits for your word',
      ancestor_cancelling:
        'No agent will take it from the queue: a cancel of a goal or stage over it waits for an answer',
      ancestor_waits:
        'No agent will take it from the queue: unfinished work blocks a goal or stage over it',
      ancestor_closed: 'No agent will take it from the queue: a goal or stage over it is closed',
      queue_off:
        'No agent will take it from the queue: you hand out the work in this space yourself',
      outside_space: 'No agent will take it from this space’s queue: it lies in another space',
    },
    withheldShort: {
      held: 'held',
      waits: 'blocked',
      question: 'awaits answer',
      watch: 'awaits a condition',
      no_start: 'cannot start',
      ancestor_triage: 'triage above',
      ancestor_deferred: 'put off above',
      ancestor_start_on_word: 'waits for your word',
      ancestor_cancelling: 'cancel above',
      ancestor_waits: 'blocked above',
      ancestor_closed: 'closed above',
      queue_off: 'by hand',
      outside_space: 'other space',
    },
  },
  ru: {
    outsideMatches: 'Другие совпадения вне колонок ({count})',
    onlyOutside: 'Все совпадения вне колонок',
    revealCard: 'К найденному · {state}',
    work: {
      waiting: 'Ждёт',
      waitingGroup: 'Ждут · {count}',
      waitingBeside: 'ждут {count}',
      yourAnswer: 'вашего ответа: {count}',
      nobody: 'Сейчас никто не работает',
      unplaced: 'ещё {count} без задачи',
      unplacedWhole:
        'Ещё {count} агент, задача не названа | Ещё {count} агента, задача не названа | Ещё {count} агентов, задача не названа',
      waits: {
        question: 'Ждёт вашего ответа',
        blocked: 'Ждёт {items}',
        blockedMore: 'Ждёт {items} и ещё {count}',
        blockedUnnamed: 'Ждёт другую задачу',
        watch: 'Ждёт условия: {condition}',
        watchMore: 'Ждёт условия: {condition}, и ещё {count}',
        watchUnnamed: 'Ждёт условия',
        unmerged:
          '{count} коммит не в основной ветке | {count} коммита не в основной ветке | {count} коммитов не в основной ветке',
        merged: 'Код влит, задача не закрыта',
        not_started: 'Взята, не начата',
        idle: 'Никто не работает {time}',
      },
    },
    columnEmpty: 'Пусто',
    columnFold: {
      fold: 'Свернуть «{state}»',
      unfold: 'Раскрыть «{state}»',
    },
    lanes: {
      counts: 'закрыто {closed} из {total}',
      fold: 'Свернуть «{lane}»',
      unfold: 'Развернуть «{lane}»',
      openGoal: 'Открыть {reference}',
      openPart: 'Открыть {reference} · {title}',
      showChain: 'Показать цепочку {reference} на доске',
      empty: 'Внутри пока нет задач.',
      inState: '{count} в «{state}»',
      offLeft: 'Левее:',
      offRight: 'Правее:',
    },
    order: {
      hint: 'Стрелки переводят фокус между задачами.',
      moved: '{reference}: {position} из {total} в «{state}»',
      movedToState: '{reference}: перенос в «{state}» выполнен',
    },
    withheld: {
      held: 'Агент не возьмёт её из очереди: над ней или над её условием уже работают',
      waits: 'Агент не возьмёт её из очереди: её блокирует незаконченная работа',
      question: 'Агент не возьмёт её из очереди: она ждёт вашего ответа',
      watch:
        'Агент не возьмёт её из очереди: она ждёт условия, которое поставил прежний исполнитель',
      no_start: 'Агент не возьмёт её из очереди: процесс не ведёт отсюда в работу',
      ancestor_triage: 'Агент не возьмёт её из очереди: цель или этап над ней не разобраны',
      ancestor_deferred: 'Агент не возьмёт её из очереди: цель или этап над ней отложены',
      ancestor_start_on_word:
        'Агент не возьмёт её из очереди: цель или этап над ней ждут вашего слова',
      ancestor_cancelling:
        'Агент не возьмёт её из очереди: отмена цели или этапа над ней ждёт ответа',
      ancestor_waits: 'Агент не возьмёт её из очереди: цель или этап над ней ждут другую работу',
      ancestor_closed: 'Агент не возьмёт её из очереди: цель или этап над ней закрыты',
      queue_off: 'Агент не возьмёт её из очереди: в этом пространстве вы раздаёте работу сами',
      outside_space: 'Агент не возьмёт её из очереди этого пространства: она из другого',
    },
    withheldShort: {
      held: 'занята',
      waits: 'ждёт',
      question: 'ждёт ответа',
      watch: 'ждёт условия',
      no_start: 'не начать',
      ancestor_triage: 'не разобрано выше',
      ancestor_deferred: 'отложено выше',
      ancestor_start_on_word: 'ждёт вашего слова',
      ancestor_cancelling: 'отмена выше',
      ancestor_waits: 'ждёт выше',
      ancestor_closed: 'закрыто выше',
      queue_off: 'вручную',
      outside_space: 'другое пространство',
    },
  },
}
