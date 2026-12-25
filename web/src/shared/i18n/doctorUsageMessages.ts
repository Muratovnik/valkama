/** Diagnostic messages for the recorded usage, as distinct from subscription quotas. */
export const doctorUsageMessages = {
  en: {
    'record-shape-missing': {
      title: 'Valkama cannot read all of the {client} sessions',
      detail:
        'Records of {client} {version} lack the fields {names}. Usage in Analytics may be incomplete.',
      fix: 'Update Valkama. If it is current, send the technical details to the maintainers.',
    },
    'record-shape-new': {
      title: 'New in {client} sessions',
      detail: 'Version {version} brought fields Valkama does not know yet: {names}',
    },
    'hook-shape-missing': {
      title: 'Valkama cannot read all of the {client} events',
      detail:
        'Events of {client} {version} lack the fields {names}. What is known of the sessions may be incomplete.',
      fix: 'Update Valkama. If it is current, send the technical details to the maintainers.',
    },
    'hook-shape-new': {
      title: 'New in {client} events',
      detail: 'Version {version} brought fields Valkama does not know yet: {names}',
    },
    'client-shapes-unreadable': {
      title: 'Client formats were not checked',
      detail: 'Whether Valkama understands the records of new client versions is unknown.',
      fix: 'Check again.',
    },
    'usage-prices': {
      title: 'Model prices',
      answer: 'Available',
      detail: 'Every model that used tokens has a price.',
    },
    'usage-prices-unlisted': {
      title: 'Model prices',
      answer: 'All public prices known',
      detail:
        'These models have no public price: {models}. The cost estimate leaves their work out; the token totals include it.',
    },
    'usage-prices-missing': {
      title: 'Some models have no price',
      detail:
        'Costs run low: they leave out the work of models without a price ({count}). The token totals include it.',
      fix: 'Update the model prices or set your own.',
    },
    'usage-prices-unreadable': {
      title: 'Model prices were not checked',
      detail: 'Whether the cost estimate includes all the work is unknown.',
      fix: 'Check again.',
    },
    'usage-copies-none': {
      title: 'Duplicate requests',
      answer: 'None',
      detail: 'No request appears in more than one run.',
    },
    'usage-copies-found': {
      title: 'Duplicate requests',
      answer: 'Counted once',
      detail: 'Found: {requests}. Other runs hold copies, and each request is in the totals once.',
    },
    'usage-copies-unreadable': {
      title: 'Duplicate requests were not checked',
      detail: 'Whether any request is counted twice is unknown.',
      fix: 'Check again.',
    },
    'usage-organization': {
      title: 'Organization data',
      answer: 'Checked',
      detail: 'An organization is known for {known} of {segments} usage segments.',
    },
    'usage-organization-none': {
      title: 'Organization data',
      answer: 'None',
      detail:
        'None of the {segments} usage segments names an organization, so there is no split by them.',
    },
    'usage-organization-unreadable': {
      title: 'Organization data was not checked',
      detail: 'Whether the split of usage by organization is complete is unknown.',
      fix: 'Check again.',
    },
    'usage-context': {
      title: 'Context breakdown',
      answer: 'Totals match',
      detail:
        'The recorded parts agree with their totals. Segments without a breakdown — {missing}.',
    },
    'usage-context-uneven': {
      title: 'Context parts do not match the usage',
      detail: 'In Analytics the parts of the context do not add up to the total tokens or cost.',
      fix: 'Recalculate the usage with the command below. Replace ID with the session number.',
    },
    'usage-context-unreadable': {
      title: 'Context composition was not checked',
      detail: 'Whether it matches the total usage is unknown.',
      fix: 'Check again.',
    },
    'usage-reading': {
      title: 'Usage recalculation',
      answer: 'Checked',
      detail: 'Runs waiting to be read again — {waiting}.',
    },
    'usage-reading-failed': {
      title: 'Usage of some sessions was not recalculated',
      detail: 'Analytics shows the earlier calculation for them.',
      fix: 'Recalculate it with the command below. Replace ID with the session number.',
    },
    'usage-reading-unreadable': {
      title: 'Usage recalculation was not checked',
      detail: 'Whether every session is counted by the present rules is unknown.',
      fix: 'Check again.',
    },
  },
  ru: {
    'record-shape-missing': {
      title: 'Valkama не всё читает в сессиях {client}',
      detail:
        'В записях {client} {version} нет полей {names}. Расход в «Аналитике» может быть неполным.',
      fix: 'Обновите Valkama. Если она последней версии, передайте разработчикам технические детали.',
    },
    'record-shape-new': {
      title: 'Новое в сессиях {client}',
      detail: 'В версии {version} появились поля, которых Valkama пока не знает: {names}',
    },
    'hook-shape-missing': {
      title: 'Valkama не всё читает в событиях {client}',
      detail:
        'В событиях {client} {version} нет полей {names}. Сведения о сессиях могут быть неполными.',
      fix: 'Обновите Valkama. Если она последней версии, передайте разработчикам технические детали.',
    },
    'hook-shape-new': {
      title: 'Новое в событиях {client}',
      detail: 'В версии {version} появились поля, которых Valkama пока не знает: {names}',
    },
    'client-shapes-unreadable': {
      title: 'Форматы клиентов не проверены',
      detail: 'Неизвестно, понимает ли Valkama записи новых версий клиентов.',
      fix: 'Повторите проверку.',
    },
    'usage-prices': {
      title: 'Цены моделей',
      answer: 'Известны',
      detail: 'Для каждой модели в отчёте найден тариф.',
    },
    'usage-prices-unlisted': {
      title: 'Цены моделей',
      answer: 'Все публичные известны',
      detail:
        'У этих моделей нет публичной цены: {models}. В оценку стоимости их работа не входит, в числе токенов она учтена.',
    },
    'usage-prices-missing': {
      title: 'У части моделей нет цены',
      detail:
        'Стоимость занижена: в неё не входит работа моделей без цены ({count}). В числе токенов она учтена.',
      fix: 'Обновите цены моделей или задайте свои.',
    },
    'usage-prices-unreadable': {
      title: 'Цены моделей не проверены',
      detail: 'Неизвестно, вся ли работа вошла в оценку стоимости.',
      fix: 'Повторите проверку.',
    },
    'usage-copies-none': {
      title: 'Повторные запросы',
      answer: 'Нет',
      detail: 'Каждый запрос встречается только в одном запуске.',
    },
    'usage-copies-found': {
      title: 'Повторные запросы',
      answer: 'Учтены один раз',
      detail:
        'Найдено: {requests}. Копии есть в других запусках, в итоги каждый запрос вошёл один раз.',
    },
    'usage-copies-unreadable': {
      title: 'Повторные запросы не проверены',
      detail: 'Неизвестно, не учтён ли какой-то запрос дважды.',
      fix: 'Повторите проверку.',
    },
    'usage-organization': {
      title: 'Учёт по организациям',
      answer: 'Проверен',
      detail: 'Организация известна для {known} из {segments} отрезков работы.',
    },
    'usage-organization-none': {
      title: 'Учёт по организациям',
      answer: 'Нет данных',
      detail:
        'Ни в одном из {segments} отрезков работы не указана организация, поэтому разбивки по ним нет.',
    },
    'usage-organization-unreadable': {
      title: 'Учёт по организациям не проверен',
      detail: 'Неизвестно, полна ли разбивка расхода по организациям.',
      fix: 'Повторите проверку.',
    },
    'usage-context': {
      title: 'Состав контекста',
      answer: 'Суммы совпадают',
      detail: 'В записях с разбивкой суммы совпадают. Отрезков без разбивки — {missing}.',
    },
    'usage-context-uneven': {
      title: 'Состав контекста не сходится с расходом',
      detail: 'В «Аналитике» части контекста не складываются в общее число токенов или стоимость.',
      fix: 'Пересчитайте расход командой ниже. Вместо ID укажите номер сессии.',
    },
    'usage-context-unreadable': {
      title: 'Состав контекста не проверен',
      detail: 'Неизвестно, сходится ли он с общим расходом.',
      fix: 'Повторите проверку.',
    },
    'usage-reading': {
      title: 'Пересчёт расхода',
      answer: 'Проверен',
      detail: 'Ждут повторной обработки — {waiting}.',
    },
    'usage-reading-failed': {
      title: 'Расход части сессий не пересчитан',
      detail: '«Аналитика» показывает для них прежний расчёт.',
      fix: 'Повторите пересчёт командой ниже. Вместо ID укажите номер сессии.',
    },
    'usage-reading-unreadable': {
      title: 'Пересчёт расхода не проверен',
      detail: 'Неизвестно, все ли сессии посчитаны по нынешним правилам.',
      fix: 'Повторите проверку.',
    },
  },
}
