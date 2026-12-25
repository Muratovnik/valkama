/**
 * The words of the texts the service composes, said from their key and values
 * (`shared/api/composedTextModel.ts`): the prompts of the questions it asks, what the
 * summary of agent decisions says was decided, the condition a watch waits for and how it
 * ended (`watchOutcomeText.ts`), and the line under an option that carries a Valkama write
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
    watch: {
      state: 'when {reference} comes to {state}',
      stateGone: 'when a deleted task comes to {state}',
      answer: 'when the question {question} is answered',
      silence: {
        card: 'when {reference} stands {n} day with nothing new | when {reference} stands {n} days with nothing new',
        question:
          'when the question {question} stands {n} day with nothing new | when the question {question} stands {n} days with nothing new',
        gone: 'when a deleted task stands {n} day with nothing new | when a deleted task stands {n} days with nothing new',
      },
      moment: 'at {at}',
      quota: 'at {at} (the quota window’s reset)',
      signal: 'on the signal {signal}',
      sessions: 'when every other session on this computer has finished',
      script: 'when `{command}` exits 0, run every {every}\u{A0}min',
      unknown: 'on a condition this version of Valkama does not know: {kind}',
      outcome: {
        came: '{reference} came to {state}',
        answered: 'the question was answered',
        silent: {
          item: 'the task stood {n} day with nothing new | the task stood {n} days with nothing new',
          question:
            'the question stood {n} day with nothing new | the question stood {n} days with nothing new',
        },
        moment: 'the moment came: {at}',
        quota: 'the quota window reset: {at}',
        signal: 'the signal {signal} came',
        sessions: {
          finished: '{n} other session finished | {n} other sessions finished',
          waiting: '{n} waits for your answer | {n} wait for your answer',
          expecting: '{n} more ended its turn and waits | {n} more ended their turns and wait',
          on: {
            owner: 'your answer on {reference}',
            session: 'another session’s answer on {reference}',
            reply: 'a reply on {reference}',
          },
          andMore: '{names} and {more} more',
          named: '{said} ({names})',
          namedMore: '{said} ({names} and {more} more)',
          cloud: 'agents in a cloud are not seen',
        },
        script: 'the script exited 0',
        script_never: 'the script answered that it will not come',
        script_changed: 'the files of its script changed ({files}), so it runs no more',
        script_gone: 'its script is registered no more',
        script_broken: {
          exit: 'the script broke: it exited {code} | the script broke {n} times in a row: it exited {code}',
          timeout:
            'the script broke: it ran past its time | the script broke {n} times in a row: it ran past its time',
          start:
            'the script broke: it could not start | the script broke {n} times in a row: it could not start',
        },
        ran_out: 'the time ran out; the condition did not come',
        deleted: 'the task it waited on was deleted',
        closed: '{reference} closed as {closed}; {state} will not come',
        cannot_come: {
          goal: '{reference} is a goal now; {state} will not come',
          task: '{reference} is a task now; {state} will not come',
        },
        unanswerable: {
          declined: 'the question was declined; no answer comes',
          expired: 'the question expired; no answer comes',
          deleted: 'the question was deleted; no answer comes',
        },
        not_waiting: 'the question no longer waits for an answer; no silence comes',
        cancelled: {
          owner: 'cancelled by the owner',
          session: 'cancelled by the session that set it',
        },
        item_closed: 'the task it stood on closed',
        owner_answered: {
          answered: 'the owner answered the question',
          declined: 'the owner declined the question',
        },
        block_forgotten:
          'nothing new for {n} day, check the reason | nothing new for {n} days, check the reason',
        put_off_date: 'the day {until} came',
        put_off_comments: '{n} new comment came | {n} new comments came',
        put_off_item: {
          completed: '{reference} is done',
          cancelled: '{reference} is cancelled',
          deleted: '{reference} is deleted',
        },
        circle: 'the tasks waited for each other: {circle}',
        did: '{outcome}; {did}',
      },
      did: {
        asked: 'the owner was asked',
        to_triage: 'the task went back to triage',
        in_triage: 'the task stood in triage already',
        closed: 'the task is closed and stays so',
        held: 'the task stays with whoever holds it',
        overtaken: 'the task stays where it stood: it was taken or moved after the watch was set',
        no_triage: 'its workflow leads to no triage from where the task stands; it stays',
        refused: 'the task stays where it stood: {refusal}',
      },
    },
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
    watch: {
      state: 'когда {reference} перейдёт в «{state}»',
      stateGone: 'когда удалённая задача перейдёт в «{state}»',
      answer: 'когда на вопрос {question} ответят',
      silence: {
        card: 'когда в {reference} {n} день не будет ничего нового | когда в {reference} {n} дня не будет ничего нового | когда в {reference} {n} дней не будет ничего нового',
        question:
          'когда вопрос {question} {n} день останется без ответа | когда вопрос {question} {n} дня останется без ответа | когда вопрос {question} {n} дней останется без ответа',
        gone: 'когда в удалённой задаче {n} день не будет ничего нового | когда в удалённой задаче {n} дня не будет ничего нового | когда в удалённой задаче {n} дней не будет ничего нового',
      },
      moment: 'когда наступит {at}',
      quota: 'при сбросе окна квоты, {at}',
      signal: 'по сигналу {signal}',
      sessions: 'когда закончат все остальные сессии на этом компьютере',
      script: 'когда `{command}` завершится с кодом 0, запуск раз в {every}\u{A0}мин',
      unknown: 'по условию, которого эта версия Valkama не знает: {kind}',
      outcome: {
        came: '{reference} перешла в «{state}»',
        answered: 'на вопрос ответили',
        silent: {
          item: 'в задаче {n} день не было ничего нового | в задаче {n} дня не было ничего нового | в задаче {n} дней не было ничего нового',
          question:
            'вопрос {n} день оставался без ответа | вопрос {n} дня оставался без ответа | вопрос {n} дней оставался без ответа',
        },
        moment: 'пришло время, {at}',
        quota: 'окно квоты сбросилось: {at}',
        signal: 'пришёл сигнал {signal}',
        sessions: {
          finished:
            'закончила {n} другая сессия | закончили {n} другие сессии | закончили {n} других сессий',
          waiting: '{n} ждёт вашего ответа | {n} ждут вашего ответа | {n} ждут вашего ответа',
          expecting:
            'ещё {n} закончила ход и ждёт | ещё {n} закончили ход и ждут | ещё {n} закончили ход и ждут',
          on: {
            owner: 'ваш ответ в {reference}',
            session: 'ответ другой сессии в {reference}',
            reply: 'ответ на комментарий в {reference}',
          },
          andMore: '{names} и ещё {more}',
          named: '{said} ({names})',
          namedMore: '{said} ({names} и ещё {more})',
          cloud: 'агентов в облаке не видно',
        },
        script: 'скрипт завершился с кодом 0',
        script_never: 'скрипт ответил, что условие не наступит',
        script_changed: 'файлы скрипта изменились ({files}), поэтому он больше не запускается',
        script_gone: 'скрипт больше не зарегистрирован',
        script_broken: {
          exit: 'скрипт сломан: код выхода {code} | скрипт сломан: {n} ошибки подряд, последняя — код выхода {code} | скрипт сломан: {n} ошибок подряд, последняя — код выхода {code}',
          timeout:
            'скрипт сломан: не уложился в своё время | скрипт сломан: {n} ошибки подряд, последняя — не уложился в своё время | скрипт сломан: {n} ошибок подряд, последняя — не уложился в своё время',
          start:
            'скрипт сломан: не удалось запустить | скрипт сломан: {n} ошибки подряд, последняя — не удалось запустить | скрипт сломан: {n} ошибок подряд, последняя — не удалось запустить',
        },
        ran_out: 'срок вышел, а условие не наступило',
        deleted: 'задачу, которую он ждал, удалили',
        closed: '{reference} закрыта в состоянии «{closed}»; «{state}» уже не наступит',
        cannot_come: {
          goal: '{reference} теперь цель; «{state}» уже не наступит',
          task: '{reference} теперь задача; «{state}» уже не наступит',
        },
        unanswerable: {
          declined: 'вопрос отклонили; ответа не будет',
          expired: 'срок вопроса истёк; ответа не будет',
          deleted: 'вопрос удалили; ответа не будет',
        },
        not_waiting: 'вопрос больше не ждёт ответа; тишины не будет',
        cancelled: {
          owner: 'снят владельцем',
          session: 'снят сессией, которая его поставила',
        },
        item_closed: 'задача, на которой он стоял, закрыта',
        owner_answered: {
          answered: 'владелец ответил на вопрос',
          declined: 'владелец отклонил вопрос',
        },
        block_forgotten:
          '{n} день ничего нового, проверьте причину | {n} дня ничего нового, проверьте причину | {n} дней ничего нового, проверьте причину',
        put_off_date: 'пришёл срок, {until}',
        put_off_comments:
          'появился {n} новый комментарий | появились {n} новых комментария | появилось {n} новых комментариев',
        put_off_item: {
          completed: '{reference} выполнена',
          cancelled: '{reference} отменена',
          deleted: '{reference} удалена',
        },
        circle: 'задачи ждали друг друга: {circle}',
        did: '{outcome}; {did}',
      },
      did: {
        asked: 'владельцу задан вопрос',
        to_triage: 'задача вернулась в разбор',
        in_triage: 'задача уже была в разборе',
        closed: 'задача закрыта и остаётся закрытой',
        held: 'задача осталась у того, кто её держит',
        overtaken:
          'задача осталась на месте: её взяли или перевели уже после постановки наблюдателя',
        no_triage: 'из её состояния процесс не ведёт в разбор; задача осталась на месте',
        refused: 'задача осталась на месте: {refusal}',
      },
    },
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
