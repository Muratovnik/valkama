/**
 * What the quota read answers, as of a moment: four accounts that between them hold every state a
 * window has. Every id, name and number is made up.
 *
 * - «Work», named by the owner and read by the poll: five hours at 62 % and fresh, the week at
 *   41 % and fresh, a model's week at 12.5 % and silent, and its usage credits.
 * - An account with no name, read by the status line: five hours at a fresh 7 % that last to the
 *   reset, 35 % spent by then, the week at 88 % and silent, the tightest week.
 * - An organization that worked and that no source read.
 * - An account known by its weekly reset alone, under which two accounts' readings may run: five
 *   hours at 74 % and fresh, the tightest five hours, and its week at 20 %.
 *
 * The tightest window of each kind is therefore never the first account, so a tile that named the
 * first account rather than the tightest would say the wrong one. No window says how a window
 * before it ended unless a spec gives it one (`previous`), and the store keeps a year.
 */
import type { Quota, QuotaAccount, QuotaShareWindow } from '@/shared/api/analyticsApi.ts'

import { momentAt } from './analytics.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const FIVE_HOURS = 5 * HOUR
const WEEK = 7 * DAY

const WORK = {
  organization: '5b0c7e21-4a3f-4d8e-9c16-2f7a8b9d0e1f',
  account_uuid: '0b7d4e19-1c2d-4e3f-8a4b-5c6d7e8f9a0b',
}
export const NIGHT = {
  organization: 'd4e8a1f0-7c2b-4e5d-8f36-a1b2c3d4e5f6',
  account_uuid: '7e6d5c4b-3a29-4180-9f8e-7d6c5b4a3928',
}
export const UNREAD = { organization: '9f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a' }

/**
 * The poll as an answer says it when the owner turned it on: a model's week and the usage
 * credits, which it alone reads, are then read as every other window.
 */
export const POLL_ON: Quota['poll'] = { on: true, only: ['extra_usage', 'week_model'] }
const SEATED = { organization: 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d' }

type Reading = [ago: number, percent: number]

/**
 * A window that is a share of a limit: its readings so many ms before `now`, the last of them
 * the latest, its reset `left` ms after `now`, and its state by the age of the latest.
 */
export function share(
  now: number,
  offset: number,
  window: {
    forecast: QuotaShareWindow['forecast']
    kind: QuotaShareWindow['kind']
    left: number
    readings: Reading[]
    source: QuotaShareWindow['latest']['source']
    model?: string
    /** How the window before it ended; none by default. */
    previous?: QuotaShareWindow['previous']
    /** Where its count restarted, as many ms before `now` as one of its readings. */
    restarts?: number[]
  },
): QuotaShareWindow {
  const at = (ms: number) => momentAt(ms, offset)
  const length = window.kind === 'five_hour' ? FIVE_HOURS : WEEK
  const resets = now + window.left
  const started = resets - length
  const readings = window.readings.map(([ago, percent]) => ({
    at: at(now - ago),
    used_percent: percent,
    source: window.source,
  }))
  const latest = readings.at(-1)
  if (!latest) throw new Error('a window has a latest reading')
  const [lastAgo = 0] = window.readings.at(-1) ?? []
  const answered: QuotaShareWindow = {
    kind: window.kind,
    model: window.model ?? null,
    state: lastAgo <= 15 * MINUTE ? 'fresh' : 'silent',
    resets_at: at(resets),
    latest,
    started_at: at(started),
    even_percent: Math.round(((now - started) / length) * 10_000) / 100,
    readings,
    restarts: (window.restarts ?? []).map((ago) => at(now - ago)),
    forecast: window.forecast,
    previous: window.previous ?? null,
  }
  const why = neverForecast(answered, window.left)
  if (why) throw new Error(`the server never answers this window: ${why}`)
  return answered
}

/** How long a window runs before its pace gives a forecast (`MIN_HISTORY_*` on the server). */
const FIRST_FORECAST = { five_hour: 5 * MINUTE, week: HOUR, week_model: HOUR }

/**
 * What of a window's forecast the server never answers (`outlook` in `server/quota/forecast.py`),
 * or null. The contract takes any of these, so a spec would check a drawing nobody can see. A
 * window past its reset is left to the spec: a page may hold an answer longer than the window.
 */
function neverForecast(window: QuotaShareWindow, left: number): string | null {
  const { forecast, kind, latest, readings } = window
  const used = latest.used_percent
  if (left <= 0) return null
  if (forecast === null) {
    const elapsed = (kind === 'five_hour' ? FIVE_HOURS : WEEK) - left
    return used >= 100 || elapsed >= FIRST_FORECAST[kind] ? 'one this old has a forecast' : null
  }
  const [low, high] = reaches(forecast)
  if (used >= 100)
    return low === 100 && high === 100 ? null : 'one read whole reaches 100 % exactly'
  if ('outcome' in forecast && forecast.outcome === 'spent') return 'one spent was read whole'
  if (low < used) return 'a forecast is never under the share spent already'
  const unused = readings.every((reading) => reading.used_percent === 0)
  return unused && high !== 0 ? 'one nothing was spent of is forecast to stay at 0' : null
}

/** The shares a forecast says a window reaches by its reset; one that runs out passes the whole. */
function reaches(forecast: NonNullable<QuotaShareWindow['forecast']>): [low: number, high: number] {
  if (!('outcome' in forecast)) return [forecast.low_percent, forecast.high_percent]
  const point = { lasts: forecast.at_reset_percent ?? 0, runs_out: Infinity, spent: 100 }
  return [point[forecast.outcome], point[forecast.outcome]]
}

/** The four accounts as of `now`, every time written at `offset` minutes east of UTC. */
export function quotaAt(now: Date | number, offset = -new Date(now).getTimezoneOffset()): Quota {
  const moment = new Date(now).getTime()
  const at = (ms: number) => momentAt(ms, offset)
  const window = (shape: Parameters<typeof share>[2]) => share(moment, offset, shape)
  const accounts: QuotaAccount[] = [
    {
      ...WORK,
      account: `${WORK.organization}/${WORK.account_uuid}`,
      weekly_reset: '1T09:00Z',
      shared: false,
      plan: 'Max',
      name: 'Work',
      organization_name: null,
      no_source: false,
      unread_time_share: null,
      windows: [
        window({
          kind: 'five_hour',
          left: 2 * HOUR,
          source: 'poll',
          readings: [
            [2.5 * HOUR, 10],
            [HOUR, 35],
            [2 * MINUTE, 62],
          ],
          forecast: {
            outcome: 'runs_out',
            runs_out_at: at(moment + 70 * MINUTE),
            at_reset_percent: null,
            basis: 'blend',
          },
        }),
        window({
          kind: 'week',
          left: 3 * DAY,
          source: 'poll',
          readings: [
            [3.5 * DAY, 8],
            [2 * DAY, 22],
            [DAY, 30],
            [2 * MINUTE, 41],
          ],
          forecast: { low_percent: 56.93, high_percent: 61.2 },
        }),
        window({
          kind: 'week_model',
          model: 'model-a',
          left: 3 * DAY,
          source: 'poll',
          readings: [[5 * HOUR, 12.5]],
          forecast: { low_percent: 21.88, high_percent: 21.88 },
        }),
        {
          kind: 'extra_usage',
          model: null,
          state: 'silent',
          resets_at: null,
          latest: { at: at(moment - 2 * DAY), source: 'poll' },
        },
      ],
    },
    {
      ...NIGHT,
      account: `${NIGHT.organization}/${NIGHT.account_uuid}`,
      weekly_reset: '3T23:00Z',
      shared: false,
      plan: null,
      name: null,
      organization_name: null,
      no_source: false,
      unread_time_share: null,
      windows: [
        window({
          kind: 'five_hour',
          left: 4 * HOUR,
          source: 'statusline',
          readings: [[3 * MINUTE, 7]],
          forecast: { outcome: 'lasts', runs_out_at: null, at_reset_percent: 35, basis: 'window' },
        }),
        window({
          kind: 'week',
          left: DAY,
          source: 'statusline',
          readings: [
            [4 * DAY, 30],
            [DAY, 70],
            [3 * HOUR, 88],
          ],
          forecast: { low_percent: 97.5, high_percent: 104.2 },
        }),
      ],
    },
    {
      ...UNREAD,
      account: `${UNREAD.organization}/`,
      account_uuid: null,
      weekly_reset: null,
      shared: false,
      plan: null,
      name: null,
      organization_name: null,
      no_source: true,
      unread_time_share: 0.99,
      windows: [],
    },
    {
      ...SEATED,
      account: `${SEATED.organization}/weekly:7T09:00Z`,
      account_uuid: null,
      weekly_reset: '7T09:00Z',
      shared: true,
      plan: null,
      name: null,
      organization_name: null,
      no_source: false,
      unread_time_share: null,
      windows: [
        window({
          kind: 'five_hour',
          left: 90 * MINUTE,
          source: 'mod',
          readings: [
            [3 * HOUR, 30],
            [5 * MINUTE, 74],
          ],
          forecast: {
            outcome: 'runs_out',
            runs_out_at: at(moment + 40 * MINUTE),
            at_reset_percent: null,
            basis: 'recent',
          },
        }),
        window({
          kind: 'week',
          left: 4 * DAY,
          source: 'mod',
          readings: [[5 * MINUTE, 20]],
          forecast: { low_percent: 46.67, high_percent: 46.67 },
        }),
      ],
    },
  ]
  return {
    now: at(moment),
    utc_offset: offset,
    fresh_for_seconds: 900,
    retained_from: at(moment - 365 * DAY),
    poll: POLL_ON,
    accounts,
  }
}

/** `quota` with the unnamed account's five hours at a fresh 0 %, a value like any other. */
export function nightAtZero(quota: Quota): Quota {
  const accounts = structuredClone(quota.accounts)
  const five = accounts.find(({ account_uuid }) => account_uuid === NIGHT.account_uuid)?.windows[0]
  if (!five || !('readings' in five)) throw new Error('the unnamed account starts with five hours')
  five.latest.used_percent = 0
  for (const reading of five.readings) reading.used_percent = 0
  five.forecast = { outcome: 'lasts', runs_out_at: null, at_reset_percent: 0, basis: 'window' }
  return { ...quota, accounts }
}

/** The answer as the server sends it. */
export const quotaAnswer = (quota: Quota) => ({ interface_version: 'valkama-analytics-api', quota })

/** The short names of the days of the week from Sunday, as each language writes them. */
const WEEKDAYS = {
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  ru: ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'],
}

// Give each assertion the concrete UTC occurrence in the fixture calendar. The page clock
// starts on 11 November 2026, Settings on the 12th.
export function resetAt(utc: string, locale: 'en' | 'ru' = 'en') {
  const reset = new Date(utc)
  const time = [reset.getHours(), reset.getMinutes()]
    .map((part) => String(part).padStart(2, '0'))
    .join(':')
  return `${WEEKDAYS[locale][reset.getDay()] ?? ''} ${time}`
}

export function withReset(name: string, utc: string, locale: 'en' | 'ru') {
  const resets = locale === 'ru' ? 'недельный сброс' : 'weekly reset'
  return `${name} · ${resets} ${resetAt(utc, locale)}`
}

/**
 * What the page calls the account known by its weekly reset alone, which falls on Sunday at 09:00
 * UTC (`7T09:00Z`), in the reader's own time and language.
 */
export const seatedName = (locale: 'en' | 'ru' = 'en') =>
  withReset('a1b2c3d4', '2026-11-15T09:00Z', locale)
export const SEATED_NAME = seatedName()

/**
 * What the page calls «Night», the account known by its UUID that nobody named: the start of its
 * UUID and when its week resets, Wednesday at 23:00 UTC (`3T23:00Z`), in the reader's own time.
 */
export const nightName = (locale: 'en' | 'ru' = 'en') =>
  withReset('7e6d5c4b', '2026-11-11T23:00Z', locale)
export const NIGHT_NAME = nightName()

/**
 * What a page that does not have the quota's answer to name it by calls «Work»: the start of its
 * UUID and when its week resets, Monday at 09:00 UTC (`1T09:00Z`), in the reader's own time.
 */
export const workName = (locale: 'en' | 'ru' = 'en') =>
  withReset('0b7d4e19', '2026-11-16T09:00Z', locale)
/** What the page calls the organization that worked and that no source read. */
export const UNREAD_NAME = '9f8e7d6c · account not known'

/** Two more accounts like «Work», each a week and a model's week, by these names and ids. */
const MORE = [
  {
    name: 'Studio',
    organization: '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f',
    account_uuid: '6f5e4d3c-2b1a-4098-8f7e-6d5c4b3a2918',
  },
  {
    name: 'Lab',
    organization: '8e9f0a1b-2c3d-4e5f-9a6b-7c8d9e0f1a2b',
    account_uuid: '2a3b4c5d-6e7f-4809-9a1b-2c3d4e5f6a7b',
  },
]

/**
 * Six accounts as of `now`: the four, then two more like «Work» under names of their own, as a
 * workstation that holds six accounts reads them.
 */
export function quotaOfSix(now: Date | number, offset = -new Date(now).getTimezoneOffset()): Quota {
  const quota = quotaAt(now, offset)
  const [work] = quota.accounts
  if (!work) throw new Error('the four accounts start with «Work»')
  const more = MORE.map((account) => ({
    ...work,
    ...account,
    account: `${account.organization}/${account.account_uuid}`,
  }))
  return { ...quota, accounts: [...quota.accounts, ...more] }
}

/** An account at the edges a forecast is drawn at, by this name and ids. */
const EDGE = {
  name: 'Edge',
  organization: '4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a',
  account_uuid: '5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b',
}

/**
 * The four accounts as of `now`, and a fifth, «Edge», at the edges a forecast is drawn at: five
 * hours spent, a week read past 100 %, and a model's week at a fresh 0 %, forecast to stay there.
 */
export function quotaOfEdges(
  now: Date | number,
  offset = -new Date(now).getTimezoneOffset(),
): Quota {
  const quota = quotaAt(now, offset)
  const moment = new Date(now).getTime()
  const window = (shape: Parameters<typeof share>[2]) => share(moment, offset, shape)
  const edge: QuotaAccount = {
    ...EDGE,
    account: `${EDGE.organization}/${EDGE.account_uuid}`,
    weekly_reset: '2T15:00Z',
    shared: false,
    organization_name: null,
    plan: 'Max',
    no_source: false,
    unread_time_share: null,
    windows: [
      window({
        kind: 'five_hour',
        left: HOUR,
        source: 'poll',
        readings: [
          [2 * HOUR, 60],
          [10 * MINUTE, 100],
        ],
        forecast: { outcome: 'spent', runs_out_at: null, at_reset_percent: null, basis: null },
      }),
      window({
        kind: 'week',
        left: DAY,
        source: 'poll',
        readings: [
          [2 * DAY, 80],
          [5 * MINUTE, 104],
        ],
        forecast: { low_percent: 100, high_percent: 100 },
      }),
      window({
        kind: 'week_model',
        model: 'model-b',
        left: 3 * DAY,
        source: 'poll',
        readings: [[5 * MINUTE, 0]],
        forecast: { low_percent: 0, high_percent: 0 },
      }),
    ],
  }
  return { ...quota, accounts: [...quota.accounts, edge] }
}
