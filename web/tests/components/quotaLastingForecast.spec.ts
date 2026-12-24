/**
 * Five hours that last to their reset draw the share they will have spent by then, as five hours
 * that run out and a week's range do (DESIGN.md, `WindowBar` and the quota's sections): a hatched
 * tail on the detailed bar from the share spent to the share the answer names at the reset, a
 * corridor on the step line to it, and the forecast's line, words with no swatch, that say that
 * share. The figures are `quotaAt`'s: 7e6d5c4b's five hours stand at a fresh 7 % four hours before
 * their reset and last to it with 35 % spent by then. A window too new for a forecast says so and
 * draws nothing ahead.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { forecastCourses, sectionWindows } from '@/pages/analytics/utils/quotaFigures.ts'

import { serveUsage } from '../fixtures/analytics.ts'
import { NIGHT_NAME, nightName, quotaAnswer, quotaAt, share } from '../fixtures/quota.ts'
import { mountAnalytics, stubAnalyticsReads } from '../support/analyticsReads.ts'
import { accountNamed, plain, showTable, tile, windowOf } from '../support/quotaPanel.ts'

/** The moment the page's reads are asked at, and the answer's. */
const NOW = new Date(2026, 10, 11, 14, 30)
const HOUR = 3_600_000

/** The quota with the account whose five hours last alone, and no work. */
const serveNight = () =>
  stubAnalyticsReads(
    (query) => serveUsage([], query),
    () => {
      const quota = quotaAt(NOW)
      return quotaAnswer({ ...quota, accounts: quota.accounts.slice(1, 2) })
    },
  )

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('five hours that last to the reset', () => {
  it('run their forecast straight from the share spent to the share named at the reset', () => {
    const night = quotaAt(NOW).accounts[1]
    if (!night) throw new Error('the second account')
    const found = sectionWindows(night, 'quota_five_hour')
    expect(found).toHaveLength(1)
    const [five] = found
    if (!five) throw new Error('its five hours')
    const course = [
      { at: NOW.getTime(), value: 7 },
      { at: NOW.getTime() + 4 * HOUR, value: 35 },
    ]
    expect(forecastCourses(five, NOW.getTime())).toEqual({ high: course, low: course })
  })

  it('name the forecast on the tile and draw it with its key in the panel in both languages', async () => {
    serveNight()
    const page = await mountAnalytics({ routeState: { by: 'quota_five_hour' } })
    // The compact track only marks measured usage. Its full text still includes the forecast.
    expect(tile(page, 'quota_five_hour').findAll('[data-mark="ahead"], .window-tick')).toHaveLength(
      0,
    )
    expect(
      plain(tile(page, 'quota_five_hour').get('.window-track').attributes('aria-label') ?? ''),
    ).toBe(
      'Five-hour quota: 7% used, steady use since the window started would be at 20% now, up to date. Forecast · By the reset: 35%. Read 3 min ago from the status line',
    )
    const window = accountNamed(page, NIGHT_NAME).get('.quota-window[data-window="five_hour"]')
    const tail = window.findAll('[data-mark="ahead"]')
    expect(tail).toHaveLength(1)
    expect(tail[0]?.attributes('style')).toMatch(/inset-inline-start: .*7%.*inline-size: .*28%/u)
    // The line is its words alone: no swatch stands before «Forecast».
    expect(window.find('[data-fact="forecast"] [data-mark="hatch"]').exists()).toBe(false)
    expect(plain(window.get('[data-fact="forecast"]').text())).toBe('Forecast · By the reset: 35%')
    // As a table the readings end with the forecast at the reset: the figure says it all.
    await showTable(page)
    const rows = accountNamed(page, NIGHT_NAME)
      .findAll('.quota-window-readings tbody tr')
      .map((row) => plain(row.text()))
    expect(rows).toHaveLength(2)
    expect(rows[1]).toMatch(/^Forecast by the reset35%Resets /u)
    page.unmount()

    serveNight()
    const ru = await mountAnalytics({ routeState: { by: 'quota_five_hour' } }, 'ru')
    const said = accountNamed(ru, nightName('ru')).get(
      '.quota-window[data-window="five_hour"] [data-fact="forecast"]',
    )
    expect(plain(said.text())).toBe('Прогноз · К сбросу: 35 %')
  })
})

it('a week begun half an hour ago says it is too new for a forecast, quieter, and draws no tail', async () => {
  stubAnalyticsReads(
    (query) => serveUsage([], query),
    () => {
      const quota = quotaAt(NOW)
      const [work] = quota.accounts
      if (!work) throw new Error('«Work» first')
      const begun = share(NOW.getTime(), -NOW.getTimezoneOffset(), {
        kind: 'week',
        left: 7 * 24 * HOUR - HOUR / 2,
        source: 'poll',
        readings: [[HOUR / 12, 2]],
        forecast: null,
      })
      return quotaAnswer({ ...quota, accounts: [{ ...work, windows: [begun] }] })
    },
  )
  const page = await mountAnalytics({ routeState: { by: 'quota_week' } })
  const account = accountNamed(page, 'Work')
  expect(windowOf(account, 'week')).toMatchObject({
    forecast: 'Too few readings for a forecast',
    tail: 0,
  })
  const line = account.get('.quota-window[data-window="week"] [data-fact="forecast"]')
  expect(line.classes('quota-window-quiet')).toBe(true)
})
