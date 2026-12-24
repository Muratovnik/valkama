/** Diagnostic messages for the recorded usage, as distinct from subscription quotas. */
export const doctorUsageMessages = {
  en: {
    'record-shape-missing': {
      title: '{client} transcripts — Data missing',
      detail:
        'Records written by {client} {version} lack fields Valkama reads: {names}. Usage from them may be incomplete.',
      fix: 'Update Valkama. If it is already current, report the field names and the client version.',
    },
    'record-shape-new': {
      title: '{client} transcripts — New format',
      detail:
        'Records written by {client} {version} contain something this Valkama does not know: {names}.',
      fix: 'Check that recent sessions show their usage in Analytics. If they do not, update Valkama.',
    },
    'hook-shape-missing': {
      title: '{client} hooks — Data missing',
      detail:
        'Hook events arrive without fields Valkama reads: {names}. Latest {client} version in its transcripts: {version}.',
      fix: 'Update Valkama. If it is already current, report the field names and the client version.',
    },
    'hook-shape-new': {
      title: '{client} hooks — New format',
      detail:
        'Hook events contain fields this Valkama does not know: {names}. Latest {client} version in its transcripts: {version}.',
      fix: 'Nothing is lost while sessions and quota appear as usual. If they do not, update Valkama.',
    },
    'client-shapes-unreadable': {
      title: 'Client formats — Not checked',
      detail: 'Valkama could not read what it recorded about client formats.',
    },
    'usage-prices': {
      title: 'Model prices — Available',
      detail: 'Every model that used tokens has a price.',
    },
    'usage-prices-unlisted': {
      title: 'Model prices — All public prices known',
      detail:
        'These models have no public price: {models}. The cost estimate leaves their work out; the token totals include it.',
    },
    'usage-prices-missing': {
      title: 'Model prices — Incomplete',
      detail:
        'Cost estimates run low for periods that include work from the {count} models without a price. The token totals still include that work.',
      fix: 'Update the model prices in Settings. A model the list does not name can be given a price of your own there. Until these models have one, compare usage by the token totals.',
    },
    'usage-prices-unreadable': {
      title: 'Model prices — Check failed',
      detail: 'Valkama could not read token usage.',
    },
    'usage-copies-none': {
      title: 'Duplicate requests — None',
      detail: 'No request appears in more than one run.',
    },
    'usage-copies-found': {
      title: 'Duplicate requests — {requests} found',
      detail:
        'Several runs contain the same requests. Each request contributes to the total only once.',
      fix: 'If the copies are unexpected, check which client writes the same request to several logs.',
    },
    'usage-copies-unreadable': {
      title: 'Duplicate requests — Not checked',
      detail: 'Valkama could not compare requests across runs.',
    },
    'usage-organization': {
      title: 'Organization data — Checked',
      detail: 'An organization is known for {known} of {segments} usage segments.',
    },
    'usage-organization-none': {
      title: 'Organization data — Missing',
      detail: 'None of the {segments} usage segments identifies an organization.',
      fix: 'Check whether recent sessions have been processed. Older transcripts may lack organization data.',
    },
    'usage-organization-unreadable': {
      title: 'Organization data — Not checked',
      detail: 'Valkama could not read the usage segments.',
    },
    'usage-context': {
      title: 'Context breakdown — Totals match',
      detail:
        'The recorded parts agree with their totals. Segments without a breakdown — {missing}.',
    },
    'usage-context-uneven': {
      title: 'Context breakdown — Totals differ',
      detail: 'The token counts or costs of the parts do not add up to the total.',
      fix: 'Recalculate usage with the command below. Replace ID with the ID of the affected session.',
    },
    'usage-context-unreadable': {
      title: 'Context breakdown — Not checked',
      detail: 'Valkama could not read usage for the parts of the context.',
    },
    'usage-reading': {
      title: 'Usage recalculation — Checked',
      detail: 'Runs waiting to be read again — {waiting}.',
    },
    'usage-reading-failed': {
      title: 'Usage recalculation — Errors',
      detail: 'Some runs still show the previous calculation.',
      fix: 'Repeat the calculation with the command below to see why it failed. Replace ID with the ID of the affected session.',
    },
    'usage-reading-unreadable': {
      title: 'Usage recalculation — Status unknown',
      detail: 'Valkama could not read the queue of runs to process again.',
    },
  },
  ru: {
    'record-shape-missing': {
      title: 'Транскрипты {client} — Не хватает данных',
      detail:
        'В записях {client} {version} нет полей, которые читает Valkama: {names}. Расход по ним может быть неполным.',
      fix: 'Обновите Valkama. Если версия последняя, сообщите названия полей и версию клиента.',
    },
    'record-shape-new': {
      title: 'Транскрипты {client} — Новый формат',
      detail: 'В записях {client} {version} есть то, чего эта версия Valkama не знает: {names}.',
      fix: 'Проверьте, что в «Аналитике» виден расход недавних сессий. Если его нет, обновите Valkama.',
    },
    'hook-shape-missing': {
      title: 'Хуки {client} — Не хватает данных',
      detail:
        'События хуков приходят без полей, которые читает Valkama: {names}. Последняя версия {client} в его транскриптах: {version}.',
      fix: 'Обновите Valkama. Если версия последняя, сообщите названия полей и версию клиента.',
    },
    'hook-shape-new': {
      title: 'Хуки {client} — Новый формат',
      detail:
        'В событиях хуков есть поля, которых эта версия Valkama не знает: {names}. Последняя версия {client} в его транскриптах: {version}.',
      fix: 'Пока сессии и квота видны как обычно, ничего не потеряно. Если их нет, обновите Valkama.',
    },
    'client-shapes-unreadable': {
      title: 'Форматы клиентов — Не проверены',
      detail: 'Не удалось прочитать, что Valkama записала о форматах клиентов.',
    },
    'usage-prices': {
      title: 'Тарифы моделей — Известны',
      detail: 'Для каждой модели в отчёте найден тариф.',
    },
    'usage-prices-unlisted': {
      title: 'Тарифы моделей — Все публичные цены известны',
      detail:
        'У этих моделей нет публичной цены: {models}. В оценку стоимости их работа не входит, в числе токенов она учтена.',
    },
    'usage-prices-missing': {
      title: 'Тарифы моделей — Не хватает данных',
      detail:
        'Оценка стоимости занижена за периоды, в которых работали модели без цены. Таких моделей: {count}. Их работа учтена в числе токенов.',
      fix: 'Обновите цены моделей в настройках. Модели, которой нет в списке, можно указать там свою цену. Пока цены нет, сравнивайте расход по числу токенов.',
    },
    'usage-prices-unreadable': {
      title: 'Тарифы моделей — Проверка не удалась',
      detail: 'Не удалось прочитать данные о расходе токенов.',
    },
    'usage-copies-none': {
      title: 'Повторные запросы — Нет',
      detail: 'Каждый запрос встречается только в одном запуске.',
    },
    'usage-copies-found': {
      title: 'Повторные запросы — Найдено {requests}',
      detail: 'Копии есть в других запусках. В итогах каждый запрос учтён один раз.',
      fix: 'Если вы не копировали транскрипты, проверьте, какой клиент записывает один запрос в разные журналы.',
    },
    'usage-copies-unreadable': {
      title: 'Повторные запросы — Не проверены',
      detail: 'Не удалось сопоставить запросы из разных запусков.',
    },
    'usage-organization': {
      title: 'Учёт по организациям — Проверен',
      detail: 'Организация известна для {known} из {segments} отрезков работы.',
    },
    'usage-organization-none': {
      title: 'Учёт по организациям — Нет данных',
      detail: 'Ни в одном из {segments} отрезков работы не указана организация.',
      fix: 'Проверьте, обработаны ли новые сессии. В старых транскриптах этих данных может не быть.',
    },
    'usage-organization-unreadable': {
      title: 'Учёт по организациям — Не проверен',
      detail: 'Не удалось прочитать данные о работе сессий.',
    },
    'usage-context': {
      title: 'Состав контекста — Суммы совпадают',
      detail: 'В записях с разбивкой суммы совпадают. Отрезков без разбивки — {missing}.',
    },
    'usage-context-uneven': {
      title: 'Состав контекста — Суммы расходятся',
      detail: 'Сумма по частям контекста отличается от общего числа токенов или стоимости.',
      fix: 'Пересчитайте расход командой ниже. Вместо ID укажите номер нужной сессии.',
    },
    'usage-context-unreadable': {
      title: 'Состав контекста — Не проверен',
      detail: 'Не удалось прочитать расход по частям контекста.',
    },
    'usage-reading': {
      title: 'Пересчёт расхода — Проверен',
      detail: 'Ждут повторной обработки — {waiting}.',
    },
    'usage-reading-failed': {
      title: 'Пересчёт расхода — Есть ошибки',
      detail: 'Для части запусков остались данные предыдущего расчёта.',
      fix: 'Повторите пересчёт командой ниже, в ответе будет причина ошибки. Вместо ID укажите номер нужной сессии.',
    },
    'usage-reading-unreadable': {
      title: 'Пересчёт расхода — Состояние неизвестно',
      detail: 'Не удалось прочитать очередь повторной обработки.',
    },
  },
}
