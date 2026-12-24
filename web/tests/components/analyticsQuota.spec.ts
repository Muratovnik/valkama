/**
 * The subscription quota on the Analytics page, against stand-ins for its usage and quota reads.
 * The oracle is the requirement: two tiles, «Five-hour quota» and «Week», stand after the token kinds
 * and before the dimensions; each names the tightest account's window — of those still standing,
 * the one whose forecast runs out first, else ends highest, never simply the first or the most
 * spent — with its share and, where it runs out before its reset, when, else its state in words.
 * Choosing one
 * opens its panel as a new place in the address. The panel has a row per account, by the name the
 * page gives an account, and for each window its bar, its share, its reset, its forecast — a
 * point for the five hours, a range for a week — and how old its reading is and who read it. No
 * source, a silent window and a fresh 0 % each read in words of their own, on the tile and in the
 * panel, and nothing adds two shares or puts money beside one. A silent window's share is drawn as
 * solid as a fresh one's and says how long it has been silent; the forecast is the bar's hatched
 * tail, which the words name «Forecast ·» on the tile and in the panel, and the readings' table
 * ends with it. The quota is read again once each live interval, whatever the period, and once
 * more each time the bar asks: never twice an interval, where the second read cuts the first short.
 *
 * The figures come from `quotaAt`: the tightest five hours is the fourth account's 74 %, which runs
 * out first, the tightest week the second account's 88 %, whose forecast ends highest, and the
 * first account is neither.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LIVE_INTERVAL } from '@/pages/analytics/composables/useLiveRefresh.ts'

import { useAccountNamesStore } from '@/shared/stores/accountNamesStore.ts'

import { serveUsage, task, value } from '../fixtures/analytics.ts'
import type { TimedStretch } from '../fixtures/analytics.ts'
import {
  NIGHT,
  NIGHT_NAME,
  quotaAnswer,
  quotaAt,
  SEATED_NAME,
  UNREAD,
  UNREAD_NAME,
} from '../fixtures/quota.ts'
import { mountAnalytics, stubAnalyticsReads } from '../support/analyticsReads.ts'
import {
  accountNamed,
  accounts,
  headings,
  plain,
  says,
  showTable,
  tile,
  windowOf,
} from '../support/quotaPanel.ts'

/** Wednesday afternoon, the moment the page's reads are asked at. */
const NOW = new Date(2026, 10, 11, 14, 30)
const HOUR = 3_600_000

const WORLD: TimedStretch[] = [
  {
    at: new Date(2026, 10, 10, 10),
    group: { work_item: task(1, 'One'), model: value('model-a') },
    spend: { seconds: 3600, tokens: 1000, cost: 1 },
  },
]

const usage = (query: URLSearchParams) => serveUsage(WORLD, query)
const quotaOf = (accounts: number[]) => () => {
  const quota = quotaAt(NOW)
  return quotaAnswer({
    ...quota,
    accounts: quota.accounts.filter((_, index) => accounts.includes(index)),
  })
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('the quota tiles', () => {
  it('stand after the token kinds and before the dimensions, and read the quota at the reader’s offset', async () => {
    const reads = stubAnalyticsReads(usage, quotaOf([0, 1, 2, 3]))
    const page = await mountAnalytics()
    const sections = page
      .findAll('.analytics-rail-entry')
      .map((one) => one.attributes('data-section'))
    expect(sections.slice(0, 10)).toEqual([
      'overview',
      'token_kind',
      'quota_five_hour',
      'quota_week',
      'pauses',
      'context_composition',
      'timeline',
      'waits',
      'mcp_activity',
      'seat',
    ])
    expect(reads.quotaAsked).toHaveLength(1)
    expect(reads.quotaAsked[0]?.get('utc_offset')).toBe(String(-NOW.getTimezoneOffset()))
  })

  it('name the tightest account’s window with its share and its run-out or state in words, never the first account', async () => {
    stubAnalyticsReads(usage, quotaOf([0, 1, 2, 3]))
    const page = await mountAnalytics()
    // The five hours run out forty minutes on, so the tile says when in place of its state.
    expect(says(page, 'quota_five_hour')).toEqual({
      lead: `Account ${SEATED_NAME}`,
      aside: '74% used',
      count: 'runs out at 15:10',
    })
    expect(says(page, 'quota_week')).toEqual({
      lead: `Account ${NIGHT_NAME}`,
      aside: '88% used',
      count: 'reading 3\u{A0}h\u{A0}ago',
    })
    // At thumbnail size only use is drawn. Pace and forecast remain in the accessible name.
    expect(tile(page, 'quota_week').get('.window-fill').classes()).toEqual(['window-fill'])
    for (const window of ['quota_week', 'quota_five_hour'] as const) {
      expect(tile(page, window).findAll('.window-ahead, .window-tick')).toHaveLength(0)
    }
    expect(
      plain(tile(page, 'quota_five_hour').get('.window-track').attributes('aria-label') ?? ''),
    ).toBe(
      'Five-hour quota: 74% used, steady use since the window started would be at 70% now, up to date. Forecast · Limit runs out at 15:10. Read 5 min ago from the mod',
    )
  })

  it('say no source, a fresh 0 % and a window reset since it was read each in words of their own', async () => {
    stubAnalyticsReads(usage, quotaOf([2]))
    const unread = await mountAnalytics()
    expect(says(unread, 'quota_five_hour')).toEqual({ lead: 'No source', aside: '', count: '' })
    expect(says(unread, 'quota_week')).toEqual({ lead: 'No source', aside: '', count: '' })
    expect(unread.find('[data-section="quota_week"] .window-track').exists()).toBe(false)
    unread.unmount()

    stubAnalyticsReads(usage, () => {
      const quota = quotaAt(NOW)
      const night = quota.accounts
        .slice(1, 2)
        .map((account) => ({ ...account, windows: account.windows.slice(0, 1) }))
      return quotaAnswer({ ...quota, accounts: night })
    })
    const zero = await mountAnalytics()
    expect(says(zero, 'quota_five_hour')).toEqual({
      lead: `Account ${NIGHT_NAME}`,
      aside: '0% used',
      count: 'up to date',
    })
    expect(zero.find('[data-section="quota_five_hour"] .window-fill').exists()).toBe(false)
    expect(says(zero, 'quota_week').lead).toBe('No reading')
    zero.unmount()

    // Read five hours ago: every five hours has reset since, every week still stands.
    stubAnalyticsReads(usage, () => quotaAnswer(quotaAt(NOW.getTime() - 5 * HOUR)))
    const reset = await mountAnalytics()
    expect(says(reset, 'quota_five_hour').lead).toBe('Quota window ended at 13:30')
    expect(says(reset, 'quota_week').lead).toBe(`Account ${NIGHT_NAME}`)
  })

  it('say that the quota could not be read, while the other tiles show their figures', async () => {
    stubAnalyticsReads(usage, () => ({ status: 503 }))
    const page = await mountAnalytics()
    expect(says(page, 'quota_week').lead).toBe('Could not be loaded')
    expect(tile(page, 'overview').get('.rail-tile-lead').text()).not.toBe('Could not be loaded')
  })

  it('open their panel as a new place in the address, which the address gives back', async () => {
    stubAnalyticsReads(usage, quotaOf([0, 1, 2, 3]))
    const page = await mountAnalytics()
    await tile(page, 'quota_week').trigger('click')
    expect(page.emitted('state')?.at(-1)).toEqual([{ by: 'quota_week' }, 'push'])
    page.unmount()

    const opened = await mountAnalytics({ routeState: { by: 'quota_week' } })
    expect(opened.get('[aria-current="page"]').attributes('data-section')).toBe('quota_week')
    // The panel's heading, the one of its level under the page's, names the section opened.
    expect(headings(opened, 2)).toEqual(['Weekly quota'])
  })
})

/** The page over a period, every timer of it on the test's clock, and the reads it asked. */
async function over(period: string) {
  vi.useFakeTimers({
    toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    now: NOW,
  })
  const reads = stubAnalyticsReads(usage, quotaOf([0, 1, 2, 3]))
  const page = await mountAnalytics({ routeState: { period } })
  return { page, reads }
}

describe('the quota read again', () => {
  // «Now» and «Today» read the page again on the interval too; «Week» does not, and its quota
  // still reads itself, since a window moves whatever period is on show.
  it.each(['now', 'today', 'week'])(
    'is one read an interval over «%s», never a second that cuts the first short',
    async (period) => {
      const { page, reads } = await over(period)
      expect(reads.quotaAsked).toHaveLength(1)
      const opened = reads.asked.length
      await vi.advanceTimersByTimeAsync(3 * LIVE_INTERVAL)
      expect(reads.quotaAsked, 'the opening and one an interval').toHaveLength(4)
      const again = reads.asked.length > opened
      expect(again, 'the page read itself again').toBe(period !== 'week')
      page.unmount()
    },
  )

  it('once more when the bar asks, and the next an interval after that', async () => {
    const { page, reads } = await over('today')
    await vi.advanceTimersByTimeAsync(10_000)
    await page.get('.analytics-refresh').trigger('click')
    await vi.advanceTimersByTimeAsync(0)
    expect(reads.quotaAsked).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(LIVE_INTERVAL - 1)
    expect(reads.quotaAsked).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(1)
    expect(reads.quotaAsked).toHaveLength(3)
    page.unmount()
  })
})

describe('the quota panel', () => {
  it('names a matching account by email and keeps an explicit alias beside its plan', async () => {
    stubAnalyticsReads(usage, () => {
      const quota = quotaAt(NOW)
      const accounts = quota.accounts.slice(0, 2).map((account, index) => ({
        ...account,
        email: index ? 'night@example.invalid' : 'desk@example.invalid',
        plan: 'Pro',
      }))
      return quotaAnswer({ ...quota, accounts })
    })
    const page = await mountAnalytics({ routeState: { by: 'quota_week' } })
    const work = accountNamed(page, 'Work').get('[data-account-head="facts"]')
    expect(work.text()).toContain('desk@example.invalid')
    expect(work.text()).toContain('Pro')
    expect(accountNamed(page, 'night@example.invalid').text()).toContain('Pro')

    // A fresh directory replaces old aliases, while a login address still identifies the account.
    useAccountNamesStore().known = true
    await page.vm.$nextTick()
    expect(accountNamed(page, 'desk@example.invalid').text()).toContain('Pro')
    expect(accountNamed(page, 'night@example.invalid').text()).toContain('Pro')
  })

  it('shows a current login separately from unattributed work', async () => {
    stubAnalyticsReads(usage, () => {
      const quota = quotaAt(NOW)
      const accounts = quota.accounts
        .filter((account) => account.no_source)
        .map((account) => ({
          ...account,
          current_login: { email: 'now@example.invalid', plan: 'Max' },
        }))
      return quotaAnswer({ ...quota, accounts })
    })
    const page = await mountAnalytics({ routeState: { by: 'quota_week' } })
    const account = accountNamed(page, UNREAD_NAME)
    expect(account.get('[data-state="current-login"]').text()).toContain('now@example.invalid')
    expect(account.get('[data-state="current-login"]').text()).toContain('Max')
    expect(account.get('[data-state="no-source"]').text()).toContain('No quota data')
  })

  it('keeps the same single menu beside a named or unnamed account', async () => {
    stubAnalyticsReads(usage, quotaOf([0, 1]))
    const page = await mountAnalytics({ routeState: { by: 'quota_week' } })
    for (const name of ['Work', NIGHT_NAME]) {
      const account = accountNamed(page, name)
      expect(account.findAll('[data-account-head="menu"] button')).toHaveLength(1)
      expect(account.find('[data-account-head="name-it"]').exists()).toBe(false)
      expect(account.find('[data-account-head="field"]').exists()).toBe(false)
    }
  })

  it('has a row per account by its name or what tells it apart, with its windows of the section', async () => {
    stubAnalyticsReads(usage, quotaOf([0, 1, 2, 3]))
    const page = await mountAnalytics({ routeState: { by: 'quota_week' } })
    expect(accounts(page).map((one) => one.get('.quota-account-name').text())).toEqual([
      'Work',
      NIGHT_NAME,
      SEATED_NAME,
      // With no window to show it comes after those that have one.
      UNREAD_NAME,
    ])
    const work = accountNamed(page, 'Work')
    expect(work.findAll('.quota-window').map((one) => one.get('h4').text())).toEqual([
      'All models',
      'model-a',
    ])
    expect(work.text()).toContain('Plan: Max')
    // No hint says the whole id: the account's menu, named for it, copies it.
    expect(work.get('.quota-account-name').attributes('data-tooltip')).toBeUndefined()
    expect(work.html()).not.toContain('0b7d4e19-1c2d-4e3f-8a4b-5c6d7e8f9a0b')
    expect(work.get('[data-account-head="menu"] .menu-trigger').attributes('aria-label')).toBe(
      'Account actions: Work',
    )
    expect(accountNamed(page, SEATED_NAME).text()).toContain(
      'May be two accounts: their readings run under one weekly reset',
    )
    // The usage credits are a line of their name and state, never a figure, and how old their
    // reading is and who read it is the line's hint, as a window of a share keeps it in its bar's.
    const credits = work.get('.quota-account-others li span')
    expect(plain(credits.text())).toBe('Usage credits: older reading')
    expect(plain(credits.attributes('data-tooltip') ?? '')).toMatch(
      /^No change since .+, 2 d ago, from the poll$/u,
    )
    page.unmount()

    // As a table, where no hint shows, the line says it all in words.
    stubAnalyticsReads(usage, quotaOf([0, 1, 2, 3]))
    const table = await mountAnalytics({ routeState: { by: 'quota_week' } })
    await showTable(table)
    expect(plain(accountNamed(table, 'Work').get('.quota-account-others').text())).toBe(
      'Usage credits: older reading, read 2 d ago from the poll',
    )
  })

  it('says a silent window, a fresh one and a fresh 0 % apart, with each reading’s age and source', async () => {
    stubAnalyticsReads(usage, quotaOf([0, 1, 2, 3]))
    const week = await mountAnalytics({ routeState: { by: 'quota_week' } })
    const fresh = windowOf(accountNamed(week, 'Work'), 'week')
    expect(fresh).toMatchObject({
      state: 'fresh',
      lead: '41% used · up to date',
      tail: 1,
      // The forecast, then the reset: the pace and the reading's age are the bar's hint.
      facts: ['forecast', 'reset'],
      even: 'Pace tick · steady use since the window started would be at 57% now',
      more: [],
    })
    expect(fresh.latest).toBe('Read 2 min ago from the poll')
    expect(fresh.label).toBe(
      'Weekly quota: 41% used, steady use since the window started would be at 57% now, up to date. Forecast · By the reset: 57% to 61%. Read 2 min ago from the poll',
    )
    const silent = windowOf(accountNamed(week, 'Work'), 'week_model')
    expect(silent).toMatchObject({
      state: 'silent',
      lead: '13% used · reading 5 h ago',
      filled: true,
      tail: 0,
    })
    expect(silent.latest).toMatch(/^No change since \d{2}:\d{2}, 5 h ago, from the poll$/u)
    // A week forecasts a range, said as one after «Forecast ·»; one too new for a
    // forecast says so, quieter, and draws no tail.
    expect(fresh.forecast).toBe('Forecast · By the reset: 57% to 61%')
    expect(fresh.reset).toMatch(/^Resets .+, in 3 d$/u)
    expect(silent.forecast).toBe('Too few readings for a forecast')
    const quiet = (window: string, key: string) =>
      accountNamed(week, 'Work')
        .get(`.quota-window[data-window="${window}"] [data-fact="${key}"]`)
        .classes('quota-window-quiet')
    expect([quiet('week', 'forecast'), quiet('week', 'reset')]).toEqual([false, true])
    expect(quiet('week_model', 'forecast')).toBe(true)
    week.unmount()

    stubAnalyticsReads(usage, quotaOf([0, 1, 2, 3]))
    const five = await mountAnalytics({ routeState: { by: 'quota_five_hour' } })
    const zero = windowOf(accountNamed(five, NIGHT_NAME), 'five_hour')
    // Lasting to the reset at 35 %: a tail from the track's start.
    expect(zero).toMatchObject({ lead: '0% used · up to date', filled: false, tail: 1 })
    expect(zero.latest).toBe('Read 3 min ago from the status line')
    // The five hours forecast a point: it lasts with the share spent by the reset, or runs out at
    // a time, drawn to the track's end.
    expect(zero.forecast).toBe('Forecast · By the reset: 35%')
    expect(windowOf(accountNamed(five, 'Work'), 'five_hour')).toMatchObject({
      forecast: expect.stringMatching(/^Forecast · Limit runs out at \d{2}:\d{2}$/u),
      tail: 1,
    })
    expect(windowOf(accountNamed(five, 'Work'), 'five_hour').reset).toMatch(
      /^Resets \d{2}:\d{2}, in 2 h/u,
    )
    // An organization no source read says so, and a week alone says it has no five hours.
    expect(accountNamed(five, UNREAD_NAME).get('[data-state="no-source"]').text()).toBe(
      'No quota data in the past 7 days. It comes from the Claude status line, mod or poll and from the Codex log.',
    )
    // Every account has the same menu, with the plan and shared status where known.
    const heads = five.findAll('[data-account-head]')
    expect(heads.map((one) => one.attributes('data-account-head')).join(' ')).toBe(
      'name menu facts name menu name menu facts name menu',
    )
    // Each of the three windows of five hours has its bar, its facts and its line; «Work» alone
    // has a window of money, its credits.
    const parts = accounts(five).flatMap((account) =>
      account.findAll('.window-bar, .quota-window-facts, .step-line, .quota-account-others'),
    )
    expect(parts).toHaveLength(3 * 3 + 1)
    const shares = [...heads, ...parts]
    for (const part of shares) expect(part.text()).not.toMatch(/\$|total/iu)
  })

  it('draws each window’s readings as steps, and as a table of when, how much and who read it', async () => {
    stubAnalyticsReads(usage, quotaOf([0]))
    const page = await mountAnalytics({ routeState: { by: 'quota_five_hour' } })
    const work = accountNamed(page, 'Work')
    expect(work.get('.step-line').attributes('aria-label')).toMatch(
      /^Five-hour quota of Work from .+ to .+: 10% at .+, 35% at .+, 62% at .+\. Forecast · Limit runs out at \d{2}:\d{2}\.$/u,
    )
    // The line shows the whole window, its axis naming its start and its reset two hours after
    // 14:30, on the reader's clock: the right end is never a bare time that reads as now.
    expect(
      work.findAll('[data-region="axis"] [data-moment]').map((one) => plain(one.text())),
    ).toEqual(['start 11:30', 'resets 16:30'])
    // While the window runs, now is marked on its line, and nothing is muted.
    expect(work.find('[data-mark="now"]').exists()).toBe(true)
    expect(work.get('[data-key="now"]').text()).toBe('Now')
    expect(work.find('[data-chart="steps"][data-muted]').exists()).toBe(false)
    // The panel's own switch, not a line's span, turns the readings into a table.
    await showTable(page)
    const readings = accountNamed(page, 'Work')
    expect(readings.find('.step-line').exists()).toBe(false)
    // Its three readings, and the forecast after them.
    const rows = readings.findAll('.quota-window-readings tbody tr').map((row) => plain(row.text()))
    expect(rows).toHaveLength(4)
    expect(rows[0]).toContain('the poll')
    expect(rows[3]).toMatch(/^Forecast by the reset100%Limit runs out at \d{2}:\d{2}; Resets /u)
  })

  it('names a window’s forecast on its line only while the forecast’s layer is drawn, and its table keeps it', async () => {
    stubAnalyticsReads(usage, quotaOf([0]))
    const page = await mountAnalytics({ routeState: { by: 'quota_five_hour' } })
    const line = () => accountNamed(page, 'Work').get('.step-line')
    const readings = String.raw`^Five-hour quota of Work from .+ to .+: 10% at .+, 35% at .+, 62% at .+\.`
    // Drawn, the forecast closes the line's name, as it does by default.
    expect(line().attributes('aria-label')).toMatch(
      new RegExp(String.raw`${readings} Forecast · Limit runs out at \d{2}:\d{2}\.$`, 'u'),
    )
    // Turned off from its key, the line names its readings alone, as it draws them.
    await line().get('[data-key="ahead"]').trigger('click')
    expect(line().get('[data-key="ahead"]').attributes('aria-pressed')).toBe('false')
    expect(line().attributes('aria-label')).toMatch(new RegExp(`${readings}$`, 'u'))
    expect(line().attributes('aria-label')).not.toMatch(/forecast|runs out/iu)
    // The table keeps every figure, the forecast among them.
    await showTable(page)
    const rows = accountNamed(page, 'Work')
      .findAll('.quota-window-readings tbody tr')
      .map((row) => plain(row.text()))
    expect(rows).toHaveLength(4)
    expect(rows[3]).toMatch(/^Forecast by the reset100%Limit runs out at \d{2}:\d{2}; Resets /u)
  })

  it('says a window reset since it was read where its forecast stood, and draws nothing ahead', async () => {
    // Read five hours ago: the five hours ran out at a time since past, and reset since. Its row
    // in the account's table is `quotaEndedRow.spec.ts`'s.
    stubAnalyticsReads(usage, () => quotaAnswer(quotaAt(NOW.getTime() - 5 * HOUR)))
    const page = await mountAnalytics({ routeState: { by: 'quota_five_hour' } })
    const reset = expect.stringMatching(/Window reset at \d{2}:\d{2}, no new readings\.$/u)
    const window = accountNamed(page, 'Work').get('.quota-window[data-window="five_hour"]')
    // It leads with the reset, its share before it a quieter line, and says no fact under its bar
    // (DESIGN.md § Analytics): led by its 62 %, it read as the share spent now.
    expect(window.findAll('[data-lead]').map((one) => plain(one.text()))).toEqual([
      expect.stringMatching(/^Reset at \d{2}:\d{2}, no new readings$/u),
      '62% by the reset',
    ])
    expect(window.findAll('[data-fact]')).toHaveLength(0)
    expect(window.findAll('.window-ahead')).toHaveLength(0)
    // The bar's words say the reset and the share before it; its reading, read two minutes before
    // an answer five hours ago, is old by the page's clock.
    expect(plain(window.get('.window-track').attributes('aria-label') ?? '')).toMatch(
      /^Five-hour quota: reset at \d{2}:\d{2}, no new readings; 62% by the reset\. No change since .+, 5 h ago, /u,
    )
    expect(window.get('.step-line').attributes('aria-label')).toEqual(reset)
    // Its line shows the whole window, its right end the reset that has passed, drawn in the
    // neutral ink as its bar is, with no now on it.
    expect(
      window.findAll('[data-region="axis"] [data-moment]').map((one) => plain(one.text())),
    ).toEqual([
      expect.stringMatching(/^start \d{2}:\d{2}$/u),
      expect.stringMatching(/^reset at \d{2}:\d{2}$/u),
    ])
    expect(window.find('[data-chart="steps"][data-muted]').exists()).toBe(true)
    expect(window.find('[data-mark="now"]').exists()).toBe(false)
  })

  it('says the quota could not be read, and that an organization with no source has nothing more', async () => {
    stubAnalyticsReads(usage, () => ({ status: 503 }))
    const page = await mountAnalytics({ routeState: { by: 'quota_five_hour' } })
    expect(page.text()).toContain('The quota could not be loaded.')
    page.unmount()

    stubAnalyticsReads(usage, quotaOf([2]))
    const unread = await mountAnalytics({ routeState: { by: 'quota_week' } })
    const only = accountNamed(unread, `${UNREAD.organization.slice(0, 8)} · account not known`)
    expect(only.find('.quota-window').exists()).toBe(false)
    expect(only.find('[data-state="no-source"]').exists()).toBe(true)
    expect(NIGHT.account_uuid.startsWith('7e6d5c4b')).toBe(true)
  })
})
