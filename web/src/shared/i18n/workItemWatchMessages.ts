/**
 * The watches waiting on a card: what each does when its condition comes, by its action and whom
 * it wakes, until when it waits, which session set it, and the owner's cancel of one. The
 * condition itself is the server's words.
 */
export const workItemWatchMessages = {
  en: {
    watches: {
      title: 'Watches',
      action: {
        wake: {
          all: 'Wakes the session that set it and those holding the card',
          setter: 'Wakes the session that set it',
        },
        to_triage: {
          all: 'Returns the card to triage and wakes the session that set it and those holding the card',
          setter: 'Returns the card to triage and wakes the session that set it',
        },
        ask: {
          all: 'Asks the owner and wakes the session that set it and those holding the card',
          setter: 'Asks the owner and wakes the session that set it',
        },
        unknown: 'Does nothing: this version of Valkama does not know its action, {action}',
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
    },
  },
  ru: {
    watches: {
      title: 'Наблюдатели',
      action: {
        wake: {
          all: 'Разбудит поставившую сессию и исполнителей карточки',
          setter: 'Разбудит поставившую сессию',
        },
        to_triage: {
          all: 'Вернёт карточку в разбор и разбудит поставившую сессию и исполнителей карточки',
          setter: 'Вернёт карточку в разбор и разбудит поставившую сессию',
        },
        ask: {
          all: 'Спросит владельца и разбудит поставившую сессию и исполнителей карточки',
          setter: 'Спросит владельца и разбудит поставившую сессию',
        },
        unknown: 'Ничего не сделает: эта версия Valkama не знает его действия {action}',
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
    },
  },
} as const
