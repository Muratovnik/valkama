/**
 * The context composition on the Analytics page: its section on the rail, its tile and its panel.
 * The section's heading is its name on the rail. How a request is split by source, what a row's
 * hint says, that a skill's window overlaps and is added to nothing, how the listing is split by
 * skill, what «Not attributed» is and that a cost is no bill are said once, in the section's «ⓘ»
 * (`about`), each a sentence of its own. A class is named by its key (`classes`); a subject the
 * vocabulary fixes by a word of its own (`subjects`), any other as the client wrote it; a reason
 * of «Not attributed» by its key (`reasons`). The class and subject words are the vocabulary's one
 * table (`contextSourceMessages`), «Not attributed» among the classes,
 * which a note naming it takes as `{unattributed}`; a caveat of the «ⓘ» fills nothing in
 * and names it as written. «≈» in the cost's heading is
 * held to the word after it by a no-break space, so a narrow column never leaves it on a line
 * alone. `analyticsMessages` holds these under `analytics.context`.
 */
import { contextSourceMessages } from '@/shared/i18n/contextSourceMessages.ts'

export const analyticsContextMessages = {
  en: {
    ...contextSourceMessages.en,
    section: 'Context composition',
    count: '{count} class | {count} classes',
    failed: 'The context composition could not be loaded.',
    tokens: 'Tokens',
    cost: 'Cost',
    bars: 'Tokens by class',
    klass: 'Class',
    table: 'Context by class and source',
    heads: {
      source: 'Class / source',
      cost: '≈\u{A0}Cost',
      appended: 'Added',
      read: 'Cache read',
      write: 'Cache write',
      anew: 'Input',
    },
    sortBy: 'Sort by {column}',
    total: 'Total',
    measured: 'measured {measured}, by characters {estimated}',
    window: 'while the skill ran: {tokens} · {cost}, outside the total',
    listingSplit: 'split by skill when read',
    ofListing: '{share} of the list',
    calls: 'calls: {count}',
    output: 'of it output: {tokens}',
    listing: 'Skill list',
    rest: 'Other {count} | Other {count}',
    noShare: 'share not kept',
    unnamed: 'unnamed',
    running: 'running',
    partial: 'Runs re-read: {share}. The rest stands in “{unattributed}” until it is read.',
    provisional: 'A session is still open: its rows are marked “running” and will change.',
    reasons: {
      not_reread: 'transcript not re-read',
      no_records: 'growth with no record',
      inherited: 'context from a fork',
      unknown_request: 'request with no layout',
      unknown_kind: 'attachment of an unknown kind',
    },
    about: {
      basis:
        'A request is split by source: growth between requests by the records that arrived between them, measured where one source came and by characters where several did; cache reads by each source’s live tokens.',
      share: 'A row’s hint says how much of it is measured and how much is by characters.',
      window:
        'A skill’s row says, apart, what requests cost while it ran. Those windows overlap, so they are not added to the total or the bars.',
      listing:
        'The skill list is one part of each request. Its share per skill is computed at read time from the stored share of each run.',
      unattributed:
        'The row “Not attributed” is what no record explains; its hint gives the reasons.',
      cost: 'Costs are at API prices and are not a bill.',
    },
  },
  ru: {
    ...contextSourceMessages.ru,
    section: 'Состав контекста',
    count: '{count} класс | {count} класса | {count} классов',
    failed: 'Не удалось загрузить состав контекста.',
    tokens: 'Токены',
    cost: 'Стоимость',
    bars: 'Токены по классам',
    klass: 'Класс',
    table: 'Контекст по классам и источникам',
    heads: {
      source: 'Класс / источник',
      cost: '≈\u{A0}Стоимость',
      appended: 'В контексте',
      read: 'Перечитывание',
      write: 'Запись',
      anew: 'Заново',
    },
    sortBy: 'Упорядочить по столбцу «{column}»',
    total: 'Всего',
    measured: 'измерено {measured}, по символам {estimated}',
    window: 'в ходе навыка: {tokens} · {cost}, вне суммы',
    listingSplit: 'по навыкам — при чтении',
    ofListing: '{share} списка',
    calls: 'вызовов: {count}',
    output: 'из них ответ: {tokens}',
    listing: 'Список навыков',
    rest: 'Остальные {count} | Остальные {count} | Остальные {count}',
    noShare: 'доля не сохранена',
    unnamed: 'без имени',
    running: 'идёт',
    partial: 'Перечитано {share} прогонов. Остальное до перечитывания стоит в «{unattributed}».',
    provisional: 'Сессия ещё открыта: её строки помечены «идёт» и ещё изменятся.',
    reasons: {
      not_reread: 'транскрипт не перечитан',
      no_records: 'рост без записей',
      inherited: 'контекст от развилки',
      unknown_request: 'запрос без раскладки',
      unknown_kind: 'вложение неизвестного вида',
    },
    about: {
      basis:
        'Запрос делится по источникам: рост между запросами — по записям, пришедшим между ними, измерено, если источник один, и по символам, если их несколько; перечитывание — по живым токенам каждого источника.',
      share: 'Подсказка строки говорит, сколько в ней измерено и сколько посчитано по символам.',
      window:
        'Строка навыка отдельно говорит, сколько стоили запросы в ходе навыка. Такие окна пересекаются, поэтому в сумму и в полосы они не входят.',
      listing:
        'Список навыков — одна часть каждого запроса. Его доля по навыкам рассчитывается при чтении из хранимой доли каждого прогона.',
      unattributed:
        'Строка «Не разнесено» — то, что не объясняет ни одна запись; причины — в её подсказке.',
      cost: 'Стоимость — по ценам API, это не счёт.',
    },
  },
}
