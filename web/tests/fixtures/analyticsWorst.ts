import type { Quota } from '@/shared/api/analyticsApi.ts'

import { seatValue, task, value } from './analytics.ts'
import type { TimedStretch } from './analytics.ts'
import { quotaAt, share } from './quota.ts'

const ORGANIZATION = 'deadbeef-2222-4333-8444-555566667777'
const SHORT_TITLE = 'Сверить итог'
const LONG_TITLE =
  'Восстановить связь сводного отчёта с первоначальной заявкой после повторной загрузки архива'
const LAST_TITLE = 'Vérifier la réconciliation des écritures après l’import du relevé annuel'
const KINDS = {
  input: 6_000_000,
  cached_read: 2_000_000_000,
  cache_write_5m: 90_000_000,
  cache_write_1h: 24_000_000,
  output: 30_000_000,
  reasoning: 10_000_000,
}

const name = (number: number, title: string) => `MAIN-${number} ${title}`

/** Rows enough to scroll the table many times over; a thousand took the page twenty seconds. */
export const LONG_TABLE = 200
/** The widest number a row has to hold, which the last one takes. */
const LAST_NUMBER = 1000

export const WORST_NAMES = {
  long: name(1, LONG_TITLE),
  short: name(2, SHORT_TITLE),
  last: name(LAST_NUMBER, LAST_TITLE),
  lastTitle: LAST_TITLE,
  account: 'deadbeef · аккаунт не определён',
}

/** One week with distinct task rows, one unplaced account, and all token kinds in the largest row. */
const tasks: TimedStretch[] = Array.from({ length: LONG_TABLE }, (_, index) => {
  const last = index === LONG_TABLE - 1
  const minutes = last ? 1 : 1000 - index
  const title =
    [LONG_TITLE, SHORT_TITLE][index] ??
    (last ? LAST_TITLE : `Сопоставить строки реестра, раздел ${index + 1}`)
  return {
    at: new Date(2026, 10, 9 + (index % 3), 10),
    group: {
      work_item: task(last ? LAST_NUMBER : index + 1, title),
      model: value('frontier-reasoning-2026-10-28'),
      account: value(ORGANIZATION),
      seat: seatValue(`${ORGANIZATION}/`),
    },
    spend: {
      seconds: minutes * 60,
      cost: minutes / 10,
      ...(index === 0 ? { kinds: KINDS } : {}),
    },
  }
})

export const WORST_USAGE = {
  empty: [],
  focused: tasks.slice(0, 2),
  dense: tasks,
} satisfies Record<string, readonly TimedStretch[]>

/** One past five-hour window next to the still-running control accounts in the quota fixture. */
export function worstQuota(now: Date): Quota {
  const quota = quotaAt(now)
  const [work] = quota.accounts
  if (!work) throw new Error('The quota fixture has no Work account')
  const hour = 3_600_000
  work.windows[0] = share(now.getTime(), quota.utc_offset, {
    kind: 'five_hour',
    left: -0.5 * hour,
    source: 'poll',
    readings: [
      [4.5 * hour, 20],
      [3.5 * hour, 45],
    ],
    forecast: null,
  })
  return quota
}
