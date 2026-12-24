/**
 * The pauses before model requests on the Analytics page: its section on the rail and its panel.
 * The section's heading is its name on the rail, and its rail entry says what it shows (`tile`)
 * where the others show figures. What a pause is, what the shares are of, what «cold» and the
 * background's column mean, that a person's waits are the control sample and that the filters
 * do not apply are said once, in the section's «ⓘ»
 * (`about`), each a sentence of its own; a table says only its figures. A bucket is named by
 * its span (`buckets`), keyed by the answer's bucket key with its punctuation taken out.
 * `analyticsMessages` holds these under `analytics.pauses`.
 */
export const analyticsPausesMessages = {
  en: {
    incomplete: 'No matching requests in the conversations that could be read.',
    missingTranscripts: '{count} conversation unavailable. | {count} conversations unavailable.',
    section: 'Pauses and lost cache',
    failed: 'The pauses before model requests could not be loaded.',
    failedAgain: 'The pauses could not be loaded again, so these are from the read before.',
    reading: 'Runs read: {read} of {total}.',
    none: 'No model request followed a pause in this period.',
    noPeriod: 'The period has no end yet. Choose its last day.',
    waits: {
      label: 'What the pause waited on',
      machine: 'Waited for a machine',
      person: 'Waited for a person',
      wake: 'Cache warming',
    },
    noneFor: {
      machine: 'No request followed a machine wait in this period.',
      person: 'No request followed a person in this period.',
      wake: 'The cache was never warmed in this period.',
    },
    about: {
      pause: 'A pause runs from one request being sent to the next one in the same run.',
      shares: 'Read is the share of the context read from the cache; written, written again.',
      cold: 'A request lost the cache, or is cold, when it read less than half of its context from it.',
      background:
        'Cold in background: cold requests sent during background work; Codex does not tell it.',
      person: 'Waits for a person are never warmed: they are the control sample.',
      wake: 'Cache warming is requests a keep-warm hook started so the cache does not cool; their cost is what warming cost.',
      period:
        'The period applies, in whole hours, and a project’s scope counts the runs with work in that project, each run whole; the filters do not apply.',
      cost: 'A cost is an estimate at API prices, not a bill.',
    },
    environment: '{client} · {role} · {model} · {auth}',
    clients: { claude: 'Claude Code', codex: 'Codex' },
    roles: { main: 'main session', subagent: 'subagent' },
    auth: { subscription: 'subscription', unknown: 'sign-in not known' },
    noModel: 'model not known',
    reportSource: 'Local transcripts · read {read}, missing {missing}. Report received {at}',
    noPrice: 'No price',
    unpriced: '{count} without a price',
    lost: '{cold} of {total} · {share}',
    distributionHeading: 'Requests that lost the cache, by pause length',
    distribution: 'Requests that lost the cache, by pause length · {environment}',
    table: '{environment}, by pause',
    heads: {
      pause: 'Pause',
      requests: 'Requests',
      read: 'Read',
      written: 'Written',
      cold: 'Cold',
      background: 'Cold in background',
      cost: 'Cost',
    },
    buckets: {
      m0: '< 4 min',
      m4: '4–5 min',
      m5: '5–6 min',
      m6: '6–30 min',
      m30: '30–60 min',
      m60: '60–70 min',
      m70: '70 min–3 h',
      h3: '3–12 h',
      h12: '≥ 12 h',
    },
    total: 'All pauses',
  },
  ru: {
    incomplete: 'В прочитанных беседах нет подходящих запросов.',
    missingTranscripts:
      'Недоступна {count} беседа. | Недоступны {count} беседы. | Недоступны {count} бесед.',
    section: 'Паузы и потеря кэша',
    failed: 'Не удалось загрузить паузы перед запросами к модели.',
    failedAgain: 'Не удалось загрузить паузы заново, поэтому показаны прежние.',
    reading: 'Прочитано прогонов: {read} из {total}.',
    none: 'В этом периоде ни один запрос к модели не шёл после паузы.',
    noPeriod: 'У периода ещё нет конца. Выберите его последний день.',
    waits: {
      label: 'Чего ждала пауза',
      machine: 'Ждала машину',
      person: 'Ждала человека',
      wake: 'Прогрев кэша',
    },
    noneFor: {
      machine: 'В этом периоде ни один запрос не шёл после ожидания машины.',
      person: 'В этом периоде ни один запрос не шёл после ожидания человека.',
      wake: 'В этом периоде кэш ни разу не прогревали.',
    },
    about: {
      pause: 'Пауза — время от отправки одного запроса до следующего в том же прогоне.',
      shares: 'Из кэша — доля контекста, прочитанная из кэша; в кэш — доля, записанная заново.',
      cold: 'Запрос потерял кэш, то есть холодный, если прочитал из него меньше половины своего контекста.',
      background: 'Холодные при фоне — отправленные во время фоновой работы; Codex её не сообщает.',
      person: 'Ожидания человека не греются: это контрольная выборка.',
      wake: 'Прогрев кэша — запросы, начатые хуком прогрева, чтобы кэш не остыл; их цена и есть цена прогрева.',
      period:
        'Период действует, целыми часами, а в области проекта учтены прогоны с работой в этом проекте, каждый целиком; фильтры не действуют.',
      cost: 'Цена — оценка по ценам API, а не счёт.',
    },
    environment: '{client} · {role} · {model} · {auth}',
    clients: { claude: 'Claude Code', codex: 'Codex' },
    roles: { main: 'основная сессия', subagent: 'субагент' },
    auth: { subscription: 'подписка', unknown: 'вход не известен' },
    noModel: 'модель не известна',
    reportSource:
      'Локальные журналы · прочитано: {read}, недоступно: {missing}. Отчёт получен {at}',
    noPrice: 'Нет цены',
    unpriced: '{count} без цены',
    lost: '{cold} из {total} · {share}',
    distributionHeading: 'Запросы, потерявшие кэш, по длительности паузы',
    distribution: 'Запросы, потерявшие кэш, по длительности паузы · {environment}',
    table: '{environment}, по паузам',
    heads: {
      pause: 'Пауза',
      requests: 'Запросы',
      read: 'Из кэша',
      written: 'В кэш',
      cold: 'Холодные',
      background: 'Холодные при фоне',
      cost: 'Цена',
    },
    buckets: {
      m0: '< 4 мин',
      m4: '4–5 мин',
      m5: '5–6 мин',
      m6: '6–30 мин',
      m30: '30–60 мин',
      m60: '60–70 мин',
      m70: '70 мин–3 ч',
      h3: '3–12 ч',
      h12: '≥ 12 ч',
    },
    total: 'Все паузы',
  },
} as const
