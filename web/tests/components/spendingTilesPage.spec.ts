import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { Measure } from '@/shared/api/analyticsAddress.ts'

import { serveUsage, task } from '../fixtures/analytics.ts'
import type { TimedStretch } from '../fixtures/analytics.ts'
import { aboutOf } from '../support/aboutOf.ts'
import { mountAnalytics, stubAnalyticsReads } from '../support/analyticsReads.ts'

const serve = (stretches: TimedStretch[]) =>
  stubAnalyticsReads((query) => serveUsage(stretches, query))

describe('the tiles on the page', () => {
  /** Wednesday afternoon: this week is Monday to now, held against the same days a week before. */
  const NOW = new Date(2026, 10, 11, 14, 30)
  const on = (day: number) => new Date(2026, 10, day, 10)
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('names both sets of minutes in the overview’s «ⓘ»', async () => {
    serve([
      {
        at: new Date(2026, 10, 11, 14, 10),
        group: { work_item: task(1, 'One') },
        spend: { seconds: 60 },
      },
    ])
    const page = await mountAnalytics({ routeState: { period: 'now' } })
    expect(await aboutOf(page)).toContain('Current 13:30 – 14:29 · Previous 12:30 – 13:29')
    page.unmount()
  })

  it.each([
    {
      locale: 'en',
      kinds: 'Shares of Newly processed tokens:',
      context: 'Shares of Tokens including cache reads:',
    },
    {
      locale: 'ru',
      kinds: 'Доли, Новые токены:',
      context: 'Доли, Токены с чтением кэша:',
    },
  ] as const)(
    'names the distinct bases of the token shares in $locale',
    async ({ locale, kinds, context }) => {
      serve([
        { at: on(9), group: { work_item: task(1, 'One') }, spend: { seconds: 3600, tokens: 500 } },
      ])
      const page = await mountAnalytics({}, locale)
      const shares = (section: string) =>
        page.get(`[data-section="${section}"] [role="img"]`).attributes('aria-label')
      expect(shares('token_kind')).toContain(kinds)
      expect(shares('context_composition')).toContain(context)
      page.unmount()
    },
  )

  it('read their figures from the total and the period before, and write the measure chosen', async () => {
    serve([
      {
        at: on(9),
        group: { work_item: task(1, 'One') },
        spend: { seconds: 3600, tokens: 500, cost: 1 },
      },
      {
        at: on(11),
        group: { work_item: task(2, 'Two') },
        spend: { seconds: 1800, tokens: 500, cost: 1 },
      },
      // The same days a week before: time and tokens, no price.
      { at: on(2), group: { work_item: task(1, 'One') }, spend: { seconds: 3600, tokens: 2000 } },
      // Later that week: not the same days, so not compared.
      { at: on(6), group: { work_item: task(1, 'One') }, spend: { seconds: 36_000, cost: 50 } },
    ])
    const page = await mountAnalytics()
    expect(page.get('.tile-figure[data-measure="time"]').text()).toBe('1\u{A0}h\u{A0}30\u{A0}min')
    expect(page.get('.tile-figure[data-measure="tokens"]').text()).toBe('1K')
    const radios = page.findAll('.spending-tiles [role="radio"]')
    expect(radios.map((radio) => radio.text().replaceAll(/\s/gu, ' '))).toEqual([
      expect.stringContaining('↑ 50% against Nov 2 – 4'),
      expect.stringContaining('↓ 50% against Nov 2 – 4'),
      // The week before had time and tokens but no price: no cost to compare, not nothing spent.
      expect.stringContaining('No price for Nov 2 – 4 to compare with'),
    ])
    await page.get('.tile-figure[data-measure="tokens"]').trigger('click')
    expect(page.emitted('state')?.at(-1)).toEqual([{ measure: 'tokens' }, 'replace'])
  })

  it('say what the period before spent when this one spent nothing, instead of standing empty', async () => {
    serve([{ at: on(2), group: { work_item: task(1, 'One') }, spend: { seconds: 3600, cost: 2 } }])
    const page = await mountAnalytics()
    expect(page.text()).not.toContain('Nothing was spent in this period')
    // This week's figures are real zeros, compared as such: the words for a figure the read does
    // not hold ("No time counted", "No price") are not true of them.
    const figure = (measure: Measure) => page.get(`.tile-figure[data-measure="${measure}"]`).text()
    expect(figure('time')).toBe('0\u{A0}min')
    expect(figure('tokens')).toBe('0')
    expect(figure('cost')).toBe('≈\u{A0}$0.00')
    const radios = page
      .findAll('.spending-tiles [role="radio"]')
      .map((radio) => radio.text().replaceAll(/\s/gu, ' '))
    expect(radios[0]).toContain('↓ 100% against Nov 2 – 4')
    // The week before counted no token: nothing to compare this week's zero with.
    expect(radios[1]).toContain('No tokens counted in Nov 2 – 4 to compare with')
    expect(radios[2]).toContain('↓ 100% against Nov 2 – 4')
  })
})

/**
 * The page at `now` over an hour this week and half an hour on the Tuesday of the week before:
 * the words of the first tile's change.
 */
async function tilesAt(now: string, thisWeek: string, weekBefore: string) {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) })
  serve([
    { at: new Date(thisWeek), group: { work_item: task(1, 'One') }, spend: { seconds: 3600 } },
    { at: new Date(weekBefore), group: { work_item: task(1, 'One') }, spend: { seconds: 1800 } },
  ])
  const page = await mountAnalytics()
  return { change: page.get('.spending-tiles .tile-change').text().replaceAll(/\s/gu, ' ') }
}

/**
 * This week against the same days of the week before, in a zone whose clock moves between the
 * two: Berlin leaves +02:00 for +01:00 on 25 October 2026 and goes back on 29 March. The zone is
 * pinned here, whatever the machine's, and each test first checks the offsets on either side.
 */
describe('the tiles on the page in the week after a change of time', () => {
  beforeEach(() => {
    vi.stubEnv('TZ', 'Europe/Berlin')
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it('name the week before by its own days after the autumn change', async () => {
    expect(new Date('2026-10-28T14:30:00+01:00').getTimezoneOffset()).toBe(-60)
    expect(new Date('2026-10-19T00:00:00+02:00').getTimezoneOffset()).toBe(-120)
    const { change } = await tilesAt(
      '2026-10-28T14:30:00+01:00',
      '2026-10-26T10:00:00+01:00',
      '2026-10-20T10:00:00+02:00',
    )
    expect(change).toBe('↑ 100% against Oct 19 – 21')
  })

  it('name the week before by its own days after the spring change, late in the evening', async () => {
    expect(new Date('2026-04-01T23:30:00+02:00').getTimezoneOffset()).toBe(-120)
    expect(new Date('2026-03-25T23:30:00+01:00').getTimezoneOffset()).toBe(-60)
    // Half past eleven: the same moment a week before is still Wednesday, an hour short of
    // Thursday at the offset of this week.
    const { change } = await tilesAt(
      '2026-04-01T23:30:00+02:00',
      '2026-03-30T10:00:00+02:00',
      '2026-03-24T10:00:00+01:00',
    )
    expect(change).toBe('↑ 100% against Mar 23 – 25')
  })

  // The Sunday a week after the autumn change: the same moment a week before falls on the day the
  // clocks went back, whose last hour is past midnight at the offset of its Monday.
  it.each(['22:30', '23:30'])(
    'name the week before by its own days on the Sunday after the autumn change, at %s',
    async (time) => {
      const now = `2026-11-01T${time}:00+01:00`
      expect(new Date(now).getTimezoneOffset()).toBe(-60)
      expect(new Date(`2026-10-25T${time}:00+01:00`).getTimezoneOffset()).toBe(-60)
      expect(new Date('2026-10-19T00:00:00+02:00').getTimezoneOffset()).toBe(-120)
      const { change } = await tilesAt(
        now,
        '2026-10-26T10:00:00+01:00',
        '2026-10-20T10:00:00+02:00',
      )
      expect(change).toBe('↑ 100% against Oct 19 – 25')
    },
  )

  // A zone whose clocks go forward on a Friday: Jerusalem leaves +02:00 for +03:00 on 27 March
  // 2026. In the first hour of a day after that, the same moment a week before is still the day
  // before at the offset of that week's Monday.
  it.each([
    ['Saturday', '2026-04-04', 'Mar 23 – 28'],
    ['Sunday', '2026-04-05', 'Mar 23 – 29'],
  ])(
    'name the week before by its own days just after midnight on the %s after a Friday change',
    async (_day, date, days) => {
      vi.stubEnv('TZ', 'Asia/Jerusalem')
      const now = `${date}T00:30:00+03:00`
      expect(new Date(now).getTimezoneOffset()).toBe(-180)
      expect(new Date('2026-03-23T00:00:00+02:00').getTimezoneOffset()).toBe(-120)
      expect(new Date('2026-03-28T00:30:00+03:00').getTimezoneOffset()).toBe(-180)
      const { change } = await tilesAt(
        now,
        '2026-03-30T10:00:00+03:00',
        '2026-03-24T10:00:00+02:00',
      )
      expect(change).toBe(`↑ 100% against ${days}`)
    },
  )
})
