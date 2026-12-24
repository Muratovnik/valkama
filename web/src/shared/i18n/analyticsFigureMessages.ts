/**
 * The Analytics page's three figures: what a figure absent from the read is called, a session's
 * background wait among them, what its small trend says in words, and what an hour of agent
 * time took of the tokens and the cost. That the time of agents working at once adds up, so a
 * period's agent time may be longer than the period (`timeNote`), is said in the section's «ⓘ».
 * `analyticsMessages` holds these under `analytics.figures`.
 */
export const analyticsFigureMessages = {
  en: {
    noTokens: 'No tokens',
    newTokens: 'Newly processed tokens',
    apiCost: 'Cost at API prices',
    partialApiCost: 'Partial cost at API prices',
    partialCost: 'Partial cost',
    costExcluded: 'Excluded from the estimate: {tokens}',
    noPrice: 'No price',
    noBackground: 'No background',
    backgroundDuration: 'Background · {duration}',
    backgroundUnavailable: 'Background data unavailable for this filter',
    costNote: 'The cost is an estimate at API list prices, not a bill.',
    timeNote:
      'Agent time adds up agents working at once: two agents for an hour each make 2\u{A0}h.',
    unpriced: '{count} token without a price | {count} tokens without a price',
    trend: '{measure} {per} from {from} to {to}: highest {top} ({day}), last {last}',
    trendNone: '{measure} {per}: {figure}',
    withShare: '{figure} · {share}',
    perHour: {
      cost: '${now}/h',
      costTile: '${now} an agent hour',
      costWas: '${now} an agent hour, was ${was}',
      costDetail: 'An estimate at API prices of an hour of agent time',
      tokens: '{now}/h',
      tokensTile: '{now} an agent hour',
      tokensWas: '{now} an agent hour, was {was}',
      tokensDetail: 'Tokens processed anew in an hour of agent time',
    },
  },
  ru: {
    noTokens: 'Нет токенов',
    newTokens: 'Новые токены',
    apiCost: 'Стоимость по ценам API',
    partialApiCost: 'Неполная стоимость по ценам API',
    partialCost: 'Неполная стоимость',
    costExcluded: 'В оценку не входят: {tokens}',
    noPrice: 'Нет цены',
    noBackground: 'Нет фона',
    backgroundDuration: 'Фон · {duration}',
    backgroundUnavailable: 'Нет данных о фоне для этого фильтра',
    costNote: 'Стоимость — оценка по прейскуранту API, а не счёт.',
    timeNote:
      'Время агентов, работающих одновременно, складывается: два агента по часу — 2\u{A0}ч.',
    unpriced:
      '{count}\u{A0}токен без цены | {count}\u{A0}токена без цены | {count}\u{A0}токенов без цены',
    trend: '{measure} {per} с {from} по {to}: наибольшее {top} ({day}), последнее {last}',
    trendNone: '{measure} {per}: {figure}',
    withShare: '{figure} · {share}',
    perHour: {
      cost: '{now}\u{A0}$/ч',
      costTile: 'на час агента {now}\u{A0}$',
      costWas: 'на час агента {now}\u{A0}$, было {was}\u{A0}$',
      costDetail: 'Оценка по ценам API на час работы агентов',
      tokens: '{now}/ч',
      tokensTile: 'на час агента {now}',
      tokensWas: 'на час агента {now}, было {was}',
      tokensDetail: 'Токены, обработанные заново, на час работы агентов',
    },
  },
} as const
