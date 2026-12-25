/**
 * The words of a watch: the condition it waits for and how it ended, said from their key and
 * values (`shared/lib/watchOutcomeText.ts`). They stand under `composed.watch` with the rest of
 * what the service composes (`composedTextMessages.ts`).
 */
export const watchTextMessages = {
  en: {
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
      script_idle: {
        on: 'its script has not run since {since}, so nobody checked whether it came',
        off: 'its script has not run since {since}, because scripts of agents are turned off in Settings',
      },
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
      item_deleted: 'the task it stood on, {reference}, was deleted',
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
  ru: {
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
      script_idle: {
        on: 'скрипт не запускался с {since}, поэтому никто не проверил, наступило ли условие',
        off: 'скрипт не запускался с {since}: скрипты агентов выключены в настройках',
      },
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
      item_deleted: 'задача {reference}, на которой он стоял, удалена',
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
      overtaken: 'задача осталась на месте: её взяли или перевели уже после постановки наблюдателя',
      no_triage: 'из её состояния процесс не ведёт в разбор; задача осталась на месте',
      refused: 'задача осталась на месте: {refusal}',
    },
  },
}
