/**
 * The bar of every find of the interface's own, a list's and a conversation's: its count and its
 * steps. What is searched is said by the screen that has the find.
 *
 * The count says which match is current of how many, and says so when there is none; it is the
 * bar's status, so a reader hears each step.
 */
export const findMessages = {
  en: {
    find: {
      label: 'Find',
      count: '{at} of {total}',
      none: 'No matches',
      reading: 'Searching…',
      failed: 'Search failed',
      previous: 'Previous match',
      next: 'Next match',
      close: 'Close find',
    },
  },
  ru: {
    find: {
      label: 'Найти',
      count: '{at} из {total}',
      none: 'Нет совпадений',
      reading: 'Идёт поиск…',
      failed: 'Поиск не удался',
      previous: 'Предыдущее совпадение',
      next: 'Следующее совпадение',
      close: 'Закрыть поиск',
    },
  },
}
