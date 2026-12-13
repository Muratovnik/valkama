/**
 * The rail of the Analytics page: what each section's tile says beside its name, and what its
 * share bars say in words to a reader who cannot see them. Its trend says what the page's
 * figures say of theirs (`analytics.figures.trend`). An account's figure before that is not known
 * is said shorter than the table and the cards say it (`unplaced`): beside the overview's total,
 * the whole phrase cut «6 h» at 1440px. `analyticsMessages` holds these under `analytics.rail`.
 */
export const analyticsRailMessages = {
  en: {
    move: 'Move {name}',
    earlier: 'Move up',
    later: 'Move down',
    reset: 'Restore default order',
    position: '{name}, position {position} of {total}',
    values: '{count} value | {count} values',
    noKnownValues: '0 known values',
    noData: 'No data',
    failed: 'Could not be loaded',
    from: '↑ from {before}',
    unread: 'Nothing to compare with',
    unplaced: 'Not known before',
    unknownAccount: 'Unknown · Org {organization}',
    shares: 'Shares of {measure}: {parts}',
    rest: 'the rest',
  },
  ru: {
    move: 'Переместить раздел «{name}»',
    earlier: 'Выше',
    later: 'Ниже',
    reset: 'Вернуть исходный порядок',
    position: '{name}, позиция {position} из {total}',
    values: '{count} значение | {count} значения | {count} значений',
    noKnownValues: 'Известных значений 0',
    noData: 'Нет данных',
    failed: 'Не удалось загрузить',
    from: '↑ с {before}',
    unread: 'Не с чем сравнить',
    unplaced: 'Раньше не определён',
    unknownAccount: 'Не определён · орг. {organization}',
    shares: 'Доли, {measure}: {parts}',
    rest: 'остальное',
  },
} as const
