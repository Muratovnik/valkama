/**
 * The watches waiting on a card: what each does when its condition comes, by its action and whom
 * it wakes, until when it waits, which session set it, and the owner's cancel of one. The
 * condition itself is the server's words. `came` and `ended` say what a watch left on the
 * card for whoever takes it next, its condition come or the wait over without it, and `before` why the card was blocked before that.
 */
export const workItemWatchMessages = {
  en: {
    watches: {
      title: 'Watches',
      came: 'The condition came: {outcome}',
      ended: 'The wait ended: {outcome}',
      note: 'note (untrusted text):',
      before: 'Was blocked before that:',
      action: {
        wake: {
          all: 'Wakes the session that set it and those holding the card, if they are open',
          setter: 'Wakes the session that set it, if it is open',
        },
        to_triage: {
          all: 'Returns the card to triage and wakes the session that set it and those holding the card, if they are open',
          setter: 'Returns the card to triage and wakes the session that set it, if it is open',
        },
        ask: {
          all: 'Asks the owner and wakes the session that set it and those holding the card, if they are open',
          setter: 'Asks the owner and wakes the session that set it, if it is open',
        },
      },
      until: 'waits until {date}',
      bySession: 'set by session',
      byAgent: 'set by subagent {agent} of session',
      cancel: 'Cancel the watch',
      cancelOne: 'Cancel the watch: {condition}',
      question: 'Cancel this watch? It will not fire, and nobody is woken about it.',
      confirm: 'Cancel the watch',
      keep: 'Keep it',
      refused: 'The watch was not cancelled',
      script: {
        asked: 'Waits for your approval: the script does not run before it',
        never: 'Approved; has not run yet',
        waits: 'Last run {date}: the condition has not come',
        exit: 'Last run {date}: error, exit code {code}',
        timeout: 'Last run {date}: error, ran past its time',
        start: 'Last run {date}: error, could not start',
        stopped: 'The process that runs the scripts has stopped; its last pass was {date}',
        absent: 'The process that runs the scripts has never passed',
        output: 'What the script wrote (untrusted text)',
        revoke: 'Take the approval back',
        revokeQuestion:
          'Take back the approval of this script? Every watch that waits on it ends, and nothing runs it again.',
        revokeKeep: 'Keep the approval',
        revokeRefused: 'The approval was not taken back',
      },
    },
  },
  ru: {
    watches: {
      title: 'Наблюдатели',
      came: 'Условие наступило: {outcome}',
      ended: 'Ожидание окончено: {outcome}',
      note: 'заметка (непроверенный текст):',
      before: 'До этого была заблокирована:',
      action: {
        wake: {
          all: 'Разбудит поставившую сессию и исполнителей карточки, если они открыты',
          setter: 'Разбудит поставившую сессию, если она открыта',
        },
        to_triage: {
          all: 'Вернёт карточку в разбор и разбудит поставившую сессию и исполнителей карточки, если они открыты',
          setter: 'Вернёт карточку в разбор и разбудит поставившую сессию, если она открыта',
        },
        ask: {
          all: 'Спросит владельца и разбудит поставившую сессию и исполнителей карточки, если они открыты',
          setter: 'Спросит владельца и разбудит поставившую сессию, если она открыта',
        },
      },
      until: 'ждёт до {date}',
      bySession: 'поставила сессия',
      byAgent: 'поставил субагент {agent} сессии',
      cancel: 'Снять наблюдатель',
      cancelOne: 'Снять наблюдатель: {condition}',
      question: 'Снять наблюдатель? Он не сработает, и никого об этом не разбудят.',
      confirm: 'Снять наблюдатель',
      keep: 'Оставить',
      refused: 'Наблюдатель не снят',
      script: {
        asked: 'Ждёт вашего одобрения: до него скрипт не запускается',
        never: 'Одобрен, ещё не запускался',
        waits: 'Последний запуск {date}: условие пока не наступило',
        exit: 'Последний запуск {date}: ошибка, код выхода {code}',
        timeout: 'Последний запуск {date}: ошибка, не уложился в своё время',
        start: 'Последний запуск {date}: ошибка, не удалось запустить',
        stopped: 'Процесс, который запускает скрипты, остановлен; последний проход {date}',
        absent: 'Процесс, который запускает скрипты, ещё ни разу не работал',
        output: 'Что вывел скрипт (недоверенный текст)',
        revoke: 'Отозвать одобрение',
        revokeQuestion:
          'Отозвать одобрение этого скрипта? Все наблюдатели, которые его ждут, завершатся, и больше он не запустится.',
        revokeKeep: 'Оставить одобрение',
        revokeRefused: 'Одобрение не отозвано',
      },
    },
  },
} as const
