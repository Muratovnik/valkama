/** The foreground report must get a connection before the navigation tiles. */
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { USAGE_DIMENSIONS } from '@/shared/api/analyticsApi.ts'

import { serveUsage } from '../fixtures/analytics.ts'
import { mountAnalytics, stubAnalyticsReads } from '../support/analyticsReads.ts'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 10, 11, 14, 30) })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the order of report requests', () => {
  it.each([
    ['context_composition', 'work_item'],
    ['environment', 'environment'],
  ])('reads the current period once per group in %s, including its tile', async (by, compared) => {
    const calls: URLSearchParams[] = []
    stubAnalyticsReads((query) => {
      calls.push(query)
      return serveUsage([], query)
    })
    const page = await mountAnalytics({
      routeState: { by, period: 'custom', from: '2026-10-01', to: '2026-11-09' },
    })
    const check = () => {
      for (const key of [...USAGE_DIMENSIONS, 'context_source']) {
        const group = calls.filter((query) => query.get('group_by') === key)
        expect(group, key).toHaveLength(1)
        expect(group[0]?.get('compare')).toBe(key === compared ? 'true' : null)
      }
      calls.length = 0
    }
    check()
    await page.get('.analytics-refresh').trigger('click')
    await flushPromises()
    check()
  })

  it.each([
    ['context_composition', 'context_source'],
    ['environment', 'environment'],
    ['overview', 'work_item'],
  ])('asks for %s before the background tiles on entry, change and refresh', async (by, first) => {
    const order: (string | null)[] = []
    stubAnalyticsReads((query) => {
      order.push(query.get('group_by'))
      return serveUsage([], query)
    })
    const check = () => {
      expect(order[0]).toBe(first)
      expect(order.filter((key) => key === 'context_source')).toHaveLength(1)
      for (const dimension of USAGE_DIMENSIONS) expect(order).toContain(dimension)
      order.length = 0
    }

    const page = await mountAnalytics({ routeState: { by } })
    check()
    await page.setProps({ routeState: { by, period: 'weeks4' } })
    await flushPromises()
    check()
    await page.get('.analytics-refresh').trigger('click')
    await flushPromises()
    check()
    await page.setProps({ routeState: { by: 'model', period: 'weeks4' } })
    await flushPromises()
    expect(order).not.toContain('context_source')
  })
})
