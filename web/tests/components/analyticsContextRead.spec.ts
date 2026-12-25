import { effectScope, nextTick, shallowRef } from 'vue'

import { expect, it, onTestFinished, vi } from 'vitest'

import { useContextRead } from '@/pages/analytics/composables/useContextRead.ts'

import { CONTEXT_SECTION, DEFAULT_VIEW } from '@/shared/api/analyticsAddress.ts'
import type { AnalyticsView } from '@/shared/api/analyticsAddress.ts'

import { contextAnswer } from '../fixtures/contextSection.ts'
import { stubAnalyticsReads } from '../support/analyticsReads.ts'

function contextReport(by: AnalyticsView['by']) {
  const view = shallowRef<AnalyticsView>({ ...DEFAULT_VIEW, by })
  const { held } = stubAnalyticsReads(() => 'hold')
  const scope = effectScope()
  onTestFinished(() => {
    scope.stop()
    vi.unstubAllGlobals()
  })
  const report = scope.run(() =>
    useContextRead({
      now: () => new Date(2026, 10, 11),
      scope: () => ({ projectId: null, space: null }),
      turn: () => undefined,
      view: () => view.value,
    }),
  )
  if (!report) throw new Error('Inactive test scope')
  return { ...report, held, view }
}

it('yields the first request to another section and skips a tile read replaced before the next tick', async () => {
  const { held, refresh, view, read } = contextReport(DEFAULT_VIEW.by)
  expect(held).toHaveLength(0)
  await nextTick()
  expect(held).toHaveLength(1)
  const pending = refresh()
  view.value = { ...view.value, period: 'custom' }
  expect(await pending).toBeNull()
  expect(await refresh()).toBeNull()
  expect(held).toHaveLength(1)
  expect(read.value.status).toBe('no-period')
})

it('asks immediately in Context and ignores a late failure after a successful refresh', async () => {
  const { held, read, refresh, anew } = contextReport(CONTEXT_SECTION)
  expect(held).toHaveLength(1)
  const earlier = refresh()
  const latest = refresh()
  expect(held).toHaveLength(3)
  held[2].release(contextAnswer())
  expect(await latest).toBe(true)
  held[1].release({ status: 500 })
  expect(await earlier).toBeNull()
  expect(read.value).toMatchObject({ status: 'ready', failedAgain: false, refreshing: false })

  const retry = refresh()
  expect(anew.value).toBe(false)
  expect(read.value).toMatchObject({ status: 'ready', refreshing: true })
  held[3].release({ status: 500 })
  expect(await retry).toBe(false)
  expect(read.value).toMatchObject({ status: 'ready', failedAgain: true, refreshing: false })
})
