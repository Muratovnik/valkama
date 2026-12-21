/**
 * The table a section of the Analytics page shows its values in, beside the period before, and
 * its download. Merged into the page's own words as `analytics.table`.
 *
 * A change cell that says why it has no figure (`moved`) says it in a figure's width, in every
 * language (`DESIGN.md`): the section's tiles and cards say the whole sentence
 * (`analytics.change`).
 */
export const analyticsTableMessages = {
  en: {
    title: 'Spending {by}',
    crossTitle: 'Spending {by} and {across}',
    change: 'Change',
    unread: 'The period before was not loaded, so this table shows this period alone.',
    download: 'Download CSV',
    nothingToDownload: 'Nothing to download: this view holds no value.',
    moved: {
      up: '↑ {change}',
      down: '↓ {change}',
      same: 'The same',
      none: 'Nothing before',
      unplaced: 'Unknown before',
      absent: {
        tokens: {
          before: 'Not recorded before',
          now: 'Not recorded now',
          both: 'Neither recorded',
        },
        cost: {
          partialBefore: 'Partial cost before',
          partialNow: 'Partial cost now',
          partialBoth: 'Both costs partial',
          before: 'No price before',
          now: 'No price now',
          both: 'No price in either',
        },
      },
    },
  },
  ru: {
    title: 'Расход {by}',
    crossTitle: 'Расход {by} и {across}',
    change: 'Изменение',
    unread: 'Предыдущий период не загружен, поэтому таблица показывает только этот период.',
    download: 'Скачать CSV',
    nothingToDownload: 'Нет данных для скачивания: в этом виде нет значений.',
    moved: {
      up: '↑ {change}',
      down: '↓ {change}',
      same: 'Столько же',
      none: 'Ранее ничего',
      unplaced: 'Был неизвестен',
      absent: {
        tokens: {
          before: 'Ранее нет учёта',
          now: 'Сейчас нет учёта',
          both: 'Нет учёта в обоих',
        },
        cost: {
          partialBefore: 'Ранее неполная стоимость',
          partialNow: 'Сейчас неполная стоимость',
          partialBoth: 'Обе суммы неполные',
          before: 'Ранее без цены',
          now: 'Без цены',
          both: 'Оба без цены',
        },
      },
    },
  },
} as const
