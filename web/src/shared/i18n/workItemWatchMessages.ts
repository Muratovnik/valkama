/**
 * The watches waiting on a card: what each does when its condition comes, by its action and whom
 * it wakes (`rest` and `none` once its setter will not be woken), until when it waits, which session set it, and the owner's cancel of one. The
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
      note: 'A program’s note, untrusted text',
      before: 'Was blocked before that:',
      action: {
        wake: {
          all: 'Wakes the session that set it and those holding the task, if they are open',
          setter: 'Wakes the session that set it, if it is open',
          rest: 'Wakes those holding the task, if they are open',
        },
        to_triage: {
          all: 'Returns the task to triage and wakes the session that set it and those holding the task, if they are open',
          setter: 'Returns the task to triage and wakes the session that set it, if it is open',
          rest: 'Returns the task to triage and wakes those holding it, if they are open',
          none: 'Returns the task to triage',
        },
        ask: {
          all: 'Asks the owner and wakes the session that set it and those holding the task, if they are open',
          setter: 'Asks the owner and wakes the session that set it, if it is open',
          rest: 'Asks the owner and wakes those holding the task, if they are open',
          none: 'Asks the owner',
        },
        unknown: 'Does nothing: this version of Valkama does not know its action, {action}',
      },
      until: 'Waits until {date}',
      wake: {
        until: 'The session that set it will be woken only until {date}',
        notices_off: 'The session that set it will not be woken: notices to agents are off',
        codex_off: 'The session that set it will not be woken: waking Codex is not enabled',
        no_hooks: 'The session that set it will not be woken: Valkama hooks do not run in it',
        one_turn: 'The session that set it will not be woken: it ran a single request and exits',
        client_closed: 'The session that set it will not be woken: it is closed',
        stopped:
          'The session that set it will not be woken until its next turn: its wait has ended',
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
      note: 'Заметка программы, непроверенный текст',
      before: 'До этого была заблокирована:',
      action: {
        wake: {
          all: 'Разбудит поставившую сессию и исполнителей задачи, если они открыты',
          setter: 'Разбудит поставившую сессию, если она открыта',
          rest: 'Разбудит исполнителей задачи, если они открыты',
        },
        to_triage: {
          all: 'Вернёт задачу в разбор и разбудит поставившую сессию и исполнителей задачи, если они открыты',
          setter: 'Вернёт задачу в разбор и разбудит поставившую сессию, если она открыта',
          rest: 'Вернёт задачу в разбор и разбудит её исполнителей, если они открыты',
          none: 'Вернёт задачу в разбор',
        },
        ask: {
          all: 'Спросит владельца и разбудит поставившую сессию и исполнителей задачи, если они открыты',
          setter: 'Спросит владельца и разбудит поставившую сессию, если она открыта',
          rest: 'Спросит владельца и разбудит исполнителей задачи, если они открыты',
          none: 'Спросит владельца',
        },
        unknown: 'Ничего не сделает: эта версия Valkama не знает его действия {action}',
      },
      until: 'Ждёт до {date}',
      wake: {
        until: 'Поставившую сессию разбудит только до {date}',
        notices_off: 'Поставившую сессию не разбудит: уведомления агентам выключены',
        codex_off: 'Поставившую сессию не разбудит: побудка Codex не включена',
        no_hooks: 'Поставившую сессию не разбудит: в ней не работают хуки Valkama',
        one_turn: 'Поставившую сессию не разбудит: она запущена на один запрос',
        client_closed: 'Поставившую сессию не разбудит: она закрыта',
        stopped: 'Поставившую сессию не разбудит до её следующего хода: её ожидание прекратилось',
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
