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
import { skillProfileMessages } from '@/shared/i18n/skillProfileMessages.ts'

export const analyticsContextMessages = {
  en: {
    ...contextSourceMessages.en,
    profile: skillProfileMessages.en,
    section: 'Context composition',
    count: '{count} class | {count} classes',
    failed: 'The context composition could not be loaded.',
    tokens: 'Tokens including cache reads',
    cost: 'Cost',
    bars: 'Period tokens by class',
    klass: 'Class',
    table: 'Context by class and source',
    tokenBasis: 'Period tokens and share, including cache reads',
    added: 'Tokens added to context',
    addedDetail: 'Counts additions once, excluding repeated reads.',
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
    watch: {
      title: 'Skill watch',
      browserPins: 'Pins stay in this browser.',
      readingsHelp: 'About the skill readings',
      aboutNames: 'Names come from session records and may be incomplete.',
      aboutListing:
        'The listing share is an estimate. Listed only shows skills mentioned in the list with no observed loads or activity.',
      aboutLoads: 'Load records can include reinsertions after compaction.',
      aboutWindows: 'Activity windows overlap, so their token counts and costs may overlap too.',
      search: 'Search skill names',
      onlyUnloaded: 'Listed only',
      results: 'Observed and pinned skills',
      listing: 'Listing share',
      load: 'Load records',
      window: 'Activity requests',
      metricDetail: '{tokens} · {cost}',
      unknownShare: 'Share unavailable',
      unknownCount: 'Count unavailable',
      noPrice: 'Cost unavailable',
      partialCost: '{cost} for priced tokens only',
      unobserved: 'No observation',
      running: 'Includes activity still in progress.',
      pin: 'Pin',
      unpin: 'Unpin',
      pinName: 'Pin {name}',
      unpinName: 'Unpin {name}',
      more: 'Show more skills',
      stale: 'Refresh failed. Showing the last available observations.',
      unavailable: 'Skill observations could not be loaded.',
      choosePeriod: 'Choose a period to see skill observations.',
      partial: 'Some runs still need to be re-read. More observations may become available.',
      noObserved: 'No skill names were observed for this view.',
      noMatches: 'No skills match the search or filter.',
      notInView: 'No observations for this pin in this view.',
      storageFailed:
        'Browser storage is unavailable. Changes to pins may be lost when you leave this page.',
    },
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
        'A skill’s row says, apart, what requests cost while it ran. Those windows overlap, so they are not added to the total or the charts.',
      listing:
        'The skill list is one part of each request. Its share per skill is computed at read time from the stored share of each run.',
      unattributed:
        'The row “Not attributed” is what no record explains; its hint gives the reasons.',
      cost: 'Costs are at API prices and are not a bill.',
    },
  },
  ru: {
    ...contextSourceMessages.ru,
    profile: skillProfileMessages.ru,
    section: 'Состав контекста',
    count: '{count} класс | {count} класса | {count} классов',
    failed: 'Не удалось загрузить состав контекста.',
    tokens: 'Токены с чтением кэша',
    cost: 'Стоимость',
    bars: 'Токены за период по классам',
    klass: 'Класс',
    table: 'Контекст по классам и источникам',
    tokenBasis: 'Токены и доля за период с учётом чтения кэша',
    added: 'Добавлено токенов в контекст',
    addedDetail: 'Каждое добавление учтено один раз, без перечитываний.',
    heads: {
      source: 'Класс / источник',
      cost: '≈\u{A0}Стоимость',
      appended: 'Добавлено',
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
    watch: {
      title: 'Наблюдение за навыками',
      browserPins: 'Закрепления хранятся в этом браузере.',
      readingsHelp: 'О показателях навыков',
      aboutNames: 'Имена из записей сессий могут быть неполными.',
      aboutListing:
        'Доля списка рассчитана приблизительно. Фильтр «Только в списке» оставляет навыки, для которых замечено упоминание в списке без признаков загрузки или активности.',
      aboutLoads: 'Записи загрузки могут включать повторные вставки после сжатия.',
      aboutWindows:
        'Окна активности пересекаются. Одни и те же токены и стоимость могут входить в несколько окон.',
      search: 'Поиск по именам навыков',
      onlyUnloaded: 'Только в списке',
      results: 'Замеченные и закреплённые навыки',
      listing: 'Доля списка',
      load: 'Записи загрузки',
      window: 'Запросы в ходе работы',
      metricDetail: '{tokens} · {cost}',
      unknownShare: 'Доля неизвестна',
      unknownCount: 'Количество неизвестно',
      noPrice: 'Стоимость неизвестна',
      partialCost: '{cost} за токены с известной ценой',
      unobserved: 'Нет наблюдений',
      running: 'Часть записей ещё может измениться.',
      pin: 'Закрепить',
      unpin: 'Снять',
      pinName: 'Закрепить {name}',
      unpinName: 'Снять закрепление: {name}',
      more: 'Показать ещё навыки',
      stale: 'Не удалось обновить наблюдения. Показаны последние доступные данные.',
      unavailable: 'Не удалось загрузить наблюдения за навыками.',
      choosePeriod: 'Выберите период, чтобы увидеть наблюдения за навыками.',
      partial: 'Часть прогонов ещё не перечитана. Наблюдений может стать больше.',
      noObserved: 'При выбранном периоде и фильтрах имена навыков не встречались.',
      noMatches: 'Нет навыков, подходящих под поиск или фильтр.',
      notInView: 'При выбранном периоде и фильтрах этот навык не встречался.',
      storageFailed:
        'Хранилище браузера недоступно. После ухода со страницы закрепления могут потеряться.',
    },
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
        'Строка навыка отдельно говорит, сколько стоили запросы в ходе навыка. Такие окна пересекаются, поэтому в сумму и на графики они не входят.',
      listing:
        'Список навыков — одна часть каждого запроса. Его доля по навыкам рассчитывается при чтении из хранимой доли каждого прогона.',
      unattributed:
        'Строка «Не разнесено» — то, что не объясняет ни одна запись; причины — в её подсказке.',
      cost: 'Стоимость — по ценам API, это не счёт.',
    },
  },
}
