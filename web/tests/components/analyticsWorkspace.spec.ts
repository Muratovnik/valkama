/** A workspace tab can be hidden even though the document stays visible. */
import { afterEach, describe, expect, it, vi } from 'vitest'

import { LIVE_INTERVAL } from '@/pages/analytics/composables/useLiveRefresh.ts'

import { serveUsage } from '../fixtures/analytics.ts'
import { NOW, WORLD } from '../fixtures/analyticsModule.ts'
import { quotaAnswer, quotaAt } from '../fixtures/quota.ts'
import { mountAnalytics, stubAnalyticsReads } from '../support/analyticsReads.ts'

async function over(period: string, suspended = false) {
  vi.useFakeTimers({
    toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    now: NOW,
  })
  const reads = stubAnalyticsReads(
    (query) => serveUsage(WORLD, query),
    () => quotaAnswer(quotaAt(NOW)),
  )
  const page = await mountAnalytics({ routeState: { period }, suspended })
  return { page, reads }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('two workspaces in one visible document', () => {
  it.each(['now', 'today', 'week'])(
    'pauses under another workspace tab over «%s» and catches up once',
    async (period) => {
      const { page, reads } = await over(period)
      const opened = reads.asked.length
      await vi.advanceTimersByTimeAsync(10_000)
      await page.setProps({ suspended: true })
      await vi.advanceTimersByTimeAsync(3 * LIVE_INTERVAL)
      expect(reads.quotaAsked).toHaveLength(1)
      expect(reads.asked).toHaveLength(opened)
      // The shell restores an equivalent route object. A moving «Now» is still the same preset.
      await page.setProps({ suspended: false, routeState: { period } })
      await vi.advanceTimersByTimeAsync(0)
      expect(reads.quotaAsked).toHaveLength(2)
      expect(reads.asked.length > opened).toBe(period !== 'week')
      await vi.advanceTimersByTimeAsync(LIVE_INTERVAL - 1)
      expect(reads.quotaAsked).toHaveLength(2)
      await vi.advanceTimersByTimeAsync(1)
      expect(reads.quotaAsked).toHaveLength(3)
      page.unmount()
    },
  )

  it('defers a hidden opening and any new dates until the workspace is shown', async () => {
    const { page, reads } = await over('week', true)
    await page.setProps({ routeState: { period: 'today' } })
    await vi.advanceTimersByTimeAsync(5000)
    expect(reads.quotaAsked).toHaveLength(0)
    await page.setProps({ suspended: false })
    await vi.advanceTimersByTimeAsync(0)
    expect(reads.quotaAsked).toHaveLength(1)
    expect(reads.quotaAsked[0]?.get('from')).toBe(new Date(2026, 10, 11).toISOString())
    page.unmount()
  })

  it('keeps the previous deadline when the workspace returns early', async () => {
    const { page, reads } = await over('week')
    await page.setProps({ suspended: true })
    await vi.advanceTimersByTimeAsync(LIVE_INTERVAL - 1)
    await page.setProps({ suspended: false })
    expect(reads.quotaAsked).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(reads.quotaAsked).toHaveLength(2)
    page.unmount()
  })

  it('resumes only when the document and the workspace are both visible', async () => {
    const { page, reads } = await over('week')
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await page.setProps({ suspended: true })
    await vi.advanceTimersByTimeAsync(2 * LIVE_INTERVAL)
    await page.setProps({ suspended: false })
    expect(reads.quotaAsked).toHaveLength(1)
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    expect(reads.quotaAsked).toHaveLength(2)
    page.unmount()
  })
})
