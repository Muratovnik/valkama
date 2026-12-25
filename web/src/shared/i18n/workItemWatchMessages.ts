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
