import { watchTextMessages } from '@/shared/i18n/watchTextMessages.ts'

/**
 * The words of the texts the service composes, said from their key and values
 * (`shared/api/composedTextModel.ts`): the prompts of the questions it asks, what the
 * summary of agent decisions says was decided, the condition a watch waits for and how it
 * ended (`watchTextMessages.ts`), and the line under an option that carries a Valkama write
 * (`optionActionText.ts`). Each English line says
 * what the service's own
 * English text says, in the interface's words: a step of a goal or stage is a condition, as
 * everywhere on the screen, and a question says what an agent proposes or asks for, never that
 * it was done: nothing is until the answer. What the answers are, their own controls say
 * (`answerWordMessages.ts`), so a question repeats none of them.
 *
 * A question stands under a head that names its card by number and title, and on its card under
 * the card's own, so it calls that card «this» and says neither again; another card, such as a
 * task's goal, it names by number. What is proposed comes before the agent's own words, so that
 * a long reason folds away under «Show all» and the proposal stays in sight. A title, a reason, a
 * summary and a condition's text are the agent's words and come in as values, as written.
 * `composedText.ts` puts the lines together.
 */
export const composedTextMessages = {
  en: {
    question: {
      task_filed: 'An agent proposes adding this task to {goal}.',
      task_moved_in: 'An agent proposes moving this task into {goal}.',
      task_moved_to: 'An agent proposes moving this task to “{state}”. It stands in {goal}.',
      goal_proposed: 'An agent proposes this goal.',
      goal_came_back: 'This goal was put off, and its time has come. What next?',
      put_off_asked: {
        goal: 'An agent proposes putting off this accepted goal until {until}. Its reason: {reason}',
        stage:
          'An agent proposes putting off this accepted stage until {until}. Its reason: {reason}',
        again: 'Once that comes, you are asked again.',
      },
      put_off_came: {
        until: 'Put off until {until}, and that has come. What next?',
        item: 'Put off until {item} closed, and it has. What next?',
        comments: 'Put off until {comments}, and they have come. What next?',
      },
      put_off_when_came: {
        asked: 'This was put off, and its wait is over: {outcome}. What next?',
        note: 'What came with it (untrusted text): {note}',
      },
      put_off_taken_up:
        'This was put off, and an agent wants to take it up now, before its wait is over. What next?',
      cancel_asked: {
        cancel_outside: 'An agent asks to cancel this work, filed outside its own.',
        cancel_shared: 'An agent asks to cancel this work, which other sessions work on.',
        reason: 'Its reason: {reason}',
        sessions: 'The sessions are asked as well, and their answers show here.',
        objects: '{session} objects: {reason}',
        unanswered: 'Not every session answered within a day: {sessions} did not.',
      },
      cancel_consent: {
        head: "Another session's agent asks to cancel this, work you take part in.",
        reason: 'Its reason: {reason}',
        ask: 'Answer agree, object with a reason, or move your work out of it with move_out and answer moved_out.',
      },
      confirm: {
        asked: 'All work under it is closed. Can it be closed too?',
        agent: 'An agent proposes closing it: all work under it is closed',
        agent_empty: 'An agent proposes closing it, though it has nothing under it',
        summary: ', and its summary says: {summary}',
        cancelled: 'Cancelled:',
        moved_out: 'Moved out:',
        steps: 'Its conditions:',
        noSteps: 'It has no conditions: check what was done against its description.',
        hidden:
          '({n} more line not shown: see the card) | ({n} more lines not shown: see the card)',
      },
      steps_asked: {
        goal: 'An agent proposes changing the conditions of this goal.',
        stage: 'An agent proposes changing the conditions of this stage.',
        removed: 'remove «{text}»',
        reason: 'Its reason: {reason}',
      },
      group_asked: 'Group of {n} item | Group of {n} items',
      watch_fired: 'A watch on this fired: {condition}. What should happen next?',
      watch_ended:
        'A watch on this ended without it, {condition}: {outcome}. What should happen next?',
      start_on_word: 'Accepted, to start on your word.',
    },
    decision: {
      accepted: 'accepted {reference}',
      accepted_under: 'accepted {reference} under {under}',
      accepted_label: 'accepted {reference} by the label {label}',
      moved: 'moved {reference} under {under}',
      cancelled: 'cancel {reference}',
      cancelled_following: 'cancel {reference} following question {question}',
      closed: 'close {reference}',
      put_off: 'put off {reference} until {until}: {reason}',
      steps: {
        removed: 'removed condition «{before}»',
        rewrote: 'rewrote condition «{before}» → «{after}»',
        clarified: 'clarified condition «{before}» → «{after}»',
      },
      chose: 'chose {labels}',
      group: 'group «{title}»: {answer} {count}',
      answers: { do: 'do', later: 'later', drop: 'drop' },
      items: '{n} item | {n} items',
    },
    until: {
      comments: '{n} new comment | {n} new comments',
      either: '{until} or {comments}, whichever comes first',
      item: '{item} closes',
      when: '{until}, or {condition}, whichever comes first',
    },
    watch: watchTextMessages.en,
    action: {
      named: '{reference} «{title}»',
      transition: 'Move {named} to {state}',
      close: 'Close {named} as {state}, with the summary: {done}',
      tick: 'Tick «{step}» on {named}',
      defer: 'Put {named} off until {until}: {reason}',
      defer_ask: 'Put {named} off until {until}, then ask you: {reason}',
      link: 'Link {named}: {kind} {other}',
      unlink: 'Unlink {named}: {kind} {other}',
      kinds: {
        'blocks': 'blocks',
        'discovered-from': 'discovered from',
        'duplicates': 'duplicates',
        'relates-to': 'relates to',
      },
    },
  },
  ru: {
    question: {
      task_filed: 'Агент предлагает добавить эту задачу в {goal}.',
      task_moved_in: 'Агент предлагает перенести эту задачу в {goal}.',
      task_moved_to: 'Агент предлагает перевести эту задачу в «{state}». Она стоит в {goal}.',
      goal_proposed: 'Агент предлагает эту цель.',
      goal_came_back: 'Цель была отложена, и её срок настал. Что с ней делать?',
      put_off_asked: {
        goal: 'Агент предлагает отложить эту принятую цель до {until}. Причина: {reason}',
        stage: 'Агент предлагает отложить этот принятый этап до {until}. Причина: {reason}',
        again: 'Когда это наступит, вас спросят снова.',
      },
      put_off_came: {
        until: 'Отложено до {until}, и этот срок настал. Что делать дальше?',
        item: 'Отложено до закрытия {item}, и она закрыта. Что делать дальше?',
        comments: 'Отложено до {comments}, и они появились. Что делать дальше?',
      },
      put_off_when_came: {
        asked: 'Работа была отложена, и ожидание окончено: {outcome}. Что делать дальше?',
        note: 'Что пришло вместе с этим (непроверенный текст): {note}',
      },
      put_off_taken_up:
        'Работа отложена, а агент хочет взяться за неё сейчас, не дожидаясь срока. Что делать дальше?',
      cancel_asked: {
        cancel_outside: 'Агент просит отменить эту работу, заведённую вне его собственной.',
        cancel_shared: 'Агент просит отменить эту работу, а над ней работают и другие сессии.',
        reason: 'Причина: {reason}',
        sessions: 'Сессии тоже спрошены, их ответы появятся здесь.',
        objects: '{session} возражает: {reason}',
        unanswered: 'Не все сессии ответили за сутки; не ответили: {sessions}.',
      },
      cancel_consent: {
        head: 'Агент другой сессии просит отменить эту работу, в которой вы участвуете.',
        reason: 'Причина: {reason}',
        ask: 'Ответьте agree, возразите с причиной или вынесите свою работу через move_out и ответьте moved_out.',
      },
      confirm: {
        asked: 'Всё внутри закрыто. Можно закрывать?',
        agent: 'Агент предлагает закрыть: вся работа внутри закрыта',
        agent_empty: 'Агент предлагает закрыть, хотя внутри нет работы',
        summary: ', итог агента: {summary}',
        cancelled: 'Отменено:',
        moved_out: 'Вынесено:',
        steps: 'Условия:',
        noSteps: 'Условий нет: сверьте сделанное с описанием.',
        hidden:
          '(не показана ещё {n} строка: см. карточку) | (не показаны ещё {n} строки: см. карточку) | (не показано ещё {n} строк: см. карточку)',
      },
      steps_asked: {
        goal: 'Агент предлагает изменить условия этой цели.',
        stage: 'Агент предлагает изменить условия этого этапа.',
        removed: 'снять «{text}»',
        reason: 'Причина: {reason}',
      },
      group_asked: 'Группа находок ({n})',
      watch_fired: 'Сработал наблюдатель этой задачи: {condition}. Что делать дальше?',
      watch_ended:
        'Наблюдатель этой задачи не дождался, {condition}: {outcome}. Что делать дальше?',
      start_on_word: 'Работа принята, начать её нужно по вашему слову.',
    },
    decision: {
      accepted: 'принято: {reference}',
      accepted_under: 'принято: {reference} в {under}',
      accepted_label: 'принято: {reference} по метке «{label}»',
      moved: 'перенесено: {reference} в {under}',
      cancelled: 'отмена {reference}',
      cancelled_following: 'отмена {reference} после ответа на вопрос {question}',
      closed: 'закрытие {reference}',
      put_off: 'отложено: {reference} до {until}: {reason}',
      steps: {
        removed: 'снято условие «{before}»',
        rewrote: 'переписано условие «{before}» → «{after}»',
        clarified: 'уточнено условие «{before}» → «{after}»',
      },
      chose: 'выбрано: {labels}',
      group: 'группа «{title}»: {answer}, {count}',
      answers: { do: 'делать', later: 'позже', drop: 'не делать' },
      items: '{n} находка | {n} находки | {n} находок',
    },
    until: {
      comments: '{n} нового комментария | {n} новых комментариев | {n} новых комментариев',
      either: '{until} или {comments} — что наступит раньше',
      item: 'закрытия {item}',
      when: '{until} или {condition} — что наступит раньше',
    },
    watch: watchTextMessages.ru,
    action: {
      named: '{reference} «{title}»',
      transition: 'Перевести {named} в состояние «{state}»',
      close: 'Закрыть {named} в состоянии «{state}» с итогом: {done}',
      tick: 'Отметить «{step}» в {named}',
      defer: 'Отложить {named} до {until}: {reason}',
      defer_ask: 'Отложить {named} до {until}, затем спросить вас: {reason}',
      link: 'Связать {named}: {kind} {other}',
      unlink: 'Убрать связь {named}: {kind} {other}',
      kinds: {
        'blocks': 'блокирует',
        'discovered-from': 'обнаружено из',
        'duplicates': 'дублирует',
        'relates-to': 'связано с',
      },
    },
  },
} as const
