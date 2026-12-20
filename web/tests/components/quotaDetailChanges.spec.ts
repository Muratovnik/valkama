import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import WindowDetail from '@/pages/analytics/components/WindowDetail.vue'

import { momentAt, serveUsage } from '../fixtures/analytics.ts'
import { quotaAnswer, quotaAt } from '../fixtures/quota.ts'
import { isSpendRead, NIGHT, SPENT_NOW as NOW, SPENT_WORLD, WORK } from '../fixtures/quotaSpent.ts'
import { mountAnalytics, stubAnalyticsReads } from '../support/analyticsReads.ts'
import { says } from '../support/quotaPanel.ts'

const usage = (query: URLSearchParams) => serveUsage(SPENT_WORLD, query)
const detail = (account: string) => ({
  by: 'quota_five_hour',
  detail: JSON.stringify({ account, window: 'five_hour' }),
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('a quota breakdown left open', () => {
  it('clears the previous account before waiting for a replacement that fails', async () => {
    let hold = false
    const reads = stubAnalyticsReads(
      (query) => (hold && isSpendRead(query) ? 'hold' : usage(query)),
      () => quotaAnswer(quotaAt(NOW)),
    )
    const page = await mountAnalytics({ routeState: detail(WORK.account) })
    const panel = () => page.getComponent(WindowDetail)
    expect(panel().text()).toContain('Answer a review')
    hold = true
    await page.setProps({ routeState: detail(NIGHT.account) })
    await flushPromises()
    expect(panel().text()).not.toContain('Answer a review')
    expect(reads.held).toHaveLength(1)
    reads.held[0].release({ status: 503 })
    await flushPromises()
    expect(panel().get('[data-state="failed"]').text()).toContain('Retry')
    expect(panel().text()).not.toContain('Answer a review')
  })

  it('cancels the pending read when its start disappears and ignores a late answer', async () => {
    const quota = quotaAt(NOW)
    const reads = stubAnalyticsReads(
      (query) => (isSpendRead(query) ? 'hold' : usage(query)),
      () => quotaAnswer(quota),
    )
    const page = await mountAnalytics({ routeState: detail(WORK.account) })
    expect(reads.held).toHaveLength(1)
    const [held] = reads.held
    const signal = vi
      .mocked(fetch)
      .mock.calls.find(
        ([url]) => typeof url === 'string' && url.endsWith(held.query.toString()),
      )?.[1]?.signal
    expect(signal?.aborted).toBe(false)
    const window = quota.accounts[0].windows.find((one) => one.kind === 'five_hour')
    if (!window || !('started_at' in window)) throw new Error('missing five hours')
    window.started_at = null
    await page.get('.analytics-refresh').trigger('click')
    await flushPromises()
    expect(signal?.aborted).toBe(true)
    held.release(usage(held.query))
    await flushPromises()
    const panel = page.getComponent(WindowDetail)
    expect(panel.text()).toContain('No breakdown is available for this window.')
    expect(panel.text()).not.toContain('Answer a review')
  })
})

it.each([
  [1, 'Only the quota poll reads this window, and the poll is off'],
  [-1, 'Quota window ended at 14:29'],
] as const)('reports an imported model week with %i minute left', async (left, lead) => {
  const quota = quotaAt(NOW)
  const [work] = quota.accounts
  const model = work.windows.find((one) => one.kind === 'week_model')
  if (!model || !('readings' in model)) throw new Error('missing model week')
  const reading = { ...model.latest, source: 'import' as const }
  const week = {
    ...model,
    latest: reading,
    readings: [reading],
    resets_at: momentAt(NOW.getTime() + left * 60_000),
  }
  stubAnalyticsReads(usage, () =>
    quotaAnswer({
      ...quota,
      poll: { ...quota.poll, on: false },
      accounts: [{ ...work, windows: [week] }],
    }),
  )
  const page = await mountAnalytics()
  expect(says(page, 'quota_week').lead).toBe(lead)
})
