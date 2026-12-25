/**
 * The watches waiting on a card: what each does when its condition comes, by its action and whom
 * it wakes, until when it waits, which session set it, and the owner's cancel of one. The
 * condition itself is the server's words. `wake` says where that session will not be woken as long
 * as the watch waits. `came` and `ended` say what a wait left on the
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
          all: 'Wakes the session that set it and those holding the task, if they are open',
          setter: 'Wakes the session that set it, if it is open',
        },
        to_triage: {
          all: 'Returns the task to triage and wakes the session that set it and those holding the task, if they are open',
          setter: 'Returns the task to triage and wakes the session that set it, if it is open',
        },
        ask: {
          all: 'Asks the owner and wakes the session that set it and those holding the task, if they are open',
          setter: 'Asks the owner and wakes the session that set it, if it is open',
        },
        unknown: 'Does nothing: this version of Valkama does not know its action, {action}',
      },
      until: 'Waits until {date}',
      wake: {
        until: 'The session will be woken only until {date}',
        notices_off: 'The session will not be woken: notices to agents are off',
        codex_off: 'The session will not be woken: waking Codex is not enabled',
        no_hooks: 'The session will not be woken: Valkama hooks do not run in it',
        one_turn: 'The session will not be woken: it ran a single request and exits',
        client_closed: 'The session will not be woken: it is closed',
        stopped: 'The session will not be woken until its next turn: its wait has ended',
      },
      bySession: 'set by session',
      byAgent: 'set by subagent {agent} of session',
      cancel: 'Cancel the watch',
      cancelOne: 'Cancel the watch: {condition}',
      question: 'Cancel this watch? It will not fire, and nobody is woken about it.',
      confirm: 'Cancel the watch',
      keep: 'Keep it',
      refused: 'The watch was not cancelled',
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
          all: 'Разбудит поставившую сессию и исполнителей задачи, если они открыты',
          setter: 'Разбудит поставившую сессию, если она открыта',
        },
        to_triage: {
          all: 'Вернёт задачу в разбор и разбудит поставившую сессию и исполнителей задачи, если они открыты',
          setter: 'Вернёт задачу в разбор и разбудит поставившую сессию, если она открыта',
        },
        ask: {
          all: 'Спросит владельца и разбудит поставившую сессию и исполнителей задачи, если они открыты',
          setter: 'Спросит владельца и разбудит поставившую сессию, если она открыта',
        },
        unknown: 'Ничего не сделает: эта версия Valkama не знает его действия {action}',
      },
      until: 'Ждёт до {date}',
      wake: {
        until: 'Сессию разбудит только до {date}',
        notices_off: 'Сессию не разбудит: уведомления агентам выключены',
        codex_off: 'Сессию не разбудит: побудка Codex не включена',
        no_hooks: 'Сессию не разбудит: в ней не работают хуки Valkama',
        one_turn: 'Сессию не разбудит: она запущена на один запрос',
        client_closed: 'Сессию не разбудит: она закрыта',
        stopped: 'Сессию не разбудит до её следующего хода: её ожидание прекратилось',
      },
      bySession: 'поставила сессия',
      byAgent: 'поставил субагент {agent} сессии',
      cancel: 'Снять наблюдатель',
      cancelOne: 'Снять наблюдатель: {condition}',
      question: 'Снять наблюдатель? Он не сработает, и никого об этом не разбудят.',
      confirm: 'Снять наблюдатель',
      keep: 'Оставить',
      refused: 'Наблюдатель не снят',
    },
  },
} as const
