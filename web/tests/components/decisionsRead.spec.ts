import { effectScope, watch } from 'vue'

import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useDecisionsRead } from '@/pages/decisions/composables/useDecisionsRead.ts'

import type { Decision } from '@/shared/api/decisionsApi.ts'

import { decisionsBack, decisionsDouble } from '../support/decisionsDouble.ts'
import { serveDecisions } from './decisionsServer.ts'

const NOW = new Date('2030-03-06T15:00:00Z')
const start = () =>
  useDecisionsRead({
    query: () => ({ from: null, to: null, space: 'MAIN', project: null, points: [] }),
    view: () => 'MAIN',
  })

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('reading decisions in pages', () => {
  it('keeps already validated rows when the next page lands and publishes the last page once', async () => {
    serveDecisions(decisionsDouble(decisionsBack(401, NOW)))
    const scope = effectScope()
    const snapshots: { items: Decision[]; received: number }[] = []
    try {
      scope.run(() => {
        const { state } = start()
        watch(
          state,
          (value) => {
            if (value.status === 'ready') snapshots.push(value.payload)
          },
          { flush: 'sync' },
        )
      })
      await flushPromises()
      expect(snapshots.map(({ received }) => received)).toEqual([200, 400, 401])
      expect(snapshots.map(({ items }) => items.length)).toEqual([200, 200, 401])
      expect(snapshots[1].items).toBe(snapshots[0].items)
      expect(snapshots[2].items[0]).toBe(snapshots[0].items[0])
    } finally {
      scope.stop()
    }
  })

  it('keeps the original read time and treats a capped answer as complete after failure', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    const double = decisionsDouble(decisionsBack(5001, NOW))
    serveDecisions(double)
    const scope = effectScope()
    try {
      const report = scope.run(start)
      if (!report) throw new Error('Inactive scope')
      expect(await report.refresh()).toBe(true)
      vi.setSystemTime(new Date(NOW.getTime() + 60_000))
      serveDecisions(double, 1)
      expect(await report.refresh()).toBe(false)
      expect(report.state.value).toMatchObject({
        status: 'degraded',
        observed_at: NOW.toISOString(),
        reason: 'decisions.refreshFailed',
        payload: { received: 5000, total: 5001, reading: false },
      })
    } finally {
      scope.stop()
    }
  })
})
