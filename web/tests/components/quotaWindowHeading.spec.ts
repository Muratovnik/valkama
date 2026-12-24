/**
 * What heads a window of the quota. The oracle is the requirement: the section's name is seen once,
 * over the accounts. An account's only window is headed by where it stands, its share and state or
 * that it reset; windows of one account are told apart by what they cover. A screen reader still
 * hears the whole name of a window its lead heads.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { serveUsage } from '../fixtures/analytics.ts'
import { NIGHT_NAME, quotaAnswer, quotaAt } from '../fixtures/quota.ts'
import { mountAnalytics, stubAnalyticsReads } from '../support/analyticsReads.ts'
import { accountNamed, showTable } from '../support/quotaPanel.ts'

const NOW = new Date(2026, 10, 11, 14, 30)
const DAY = 86_400_000

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  localStorage.clear()
})

async function openWeek() {
  stubAnalyticsReads(
    (query) => serveUsage([], query),
    () => quotaAnswer(quotaAt(NOW)),
  )
  return mountAnalytics({ routeState: { by: 'quota_week' } })
}

it('names the section once and heads an account’s only window by its share and state', async () => {
  const page = await openWeek()
  const heads = page.get('.quota-panel').findAll(':is(h2, h3, h4)')
  const seen = heads.filter(
    (head) => head.text().includes('Weekly quota') && !head.find('.visually-hidden').exists(),
  )
  expect(seen.map((head) => head.element.tagName)).toEqual(['H2'])

  const only = accountNamed(page, NIGHT_NAME).get('.quota-window')
  expect(only.get('h4 .visually-hidden').text()).toBe('Weekly quota:')
  expect(only.get('h4 [data-lead="share"]').text()).toMatch(/^\d+% used · /u)
  // Its lead stands there alone, not again over its bar.
  expect(only.findAll('[data-lead="share"]')).toHaveLength(1)
})

it('says there that the window has reset, with the share before it under that', async () => {
  // The answer is from before the reset, the page from a month after it.
  vi.setSystemTime(NOW.getTime() + 30 * DAY)
  const page = await openWeek()
  const only = accountNamed(page, NIGHT_NAME).get('.quota-window')
  expect(only.get('h4 [data-lead]').attributes('data-lead')).toBe('ended')
  expect(only.find('h4 [data-lead="before"]').exists()).toBe(false)
  expect(only.find('[data-lead="before"]').exists()).toBe(true)
})

it('tells an account’s windows apart by what they cover, and any window so in a table', async () => {
  const page = await openWeek()
  const heads = (name: string) =>
    accountNamed(page, name)
      .findAll('.quota-window h4')
      .map((head) => head.text())
  expect(heads('Work')).toEqual(['All models', 'model-a'])
  await showTable(page)
  expect(heads(NIGHT_NAME)).toEqual(['All models'])
})
