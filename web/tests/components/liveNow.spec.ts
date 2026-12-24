/**
 * The board, the list and the graph mark work going on only while the news of it comes: a stream
 * lost past an ordinary break takes the marks off, and its return brings them back.
 */
import { createPinia, setActivePinia } from 'pinia'
import { effectScope, nextTick } from 'vue'

import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { useLiveNow } from '@/pages/planning/composables/useLiveNow.ts'

import type { LiveWork } from '@/shared/api/liveWorkModel.ts'
import { useLiveWorkStore } from '@/shared/stores/liveWorkStore.ts'

import { liveFrame } from '../support/liveFrame.ts'

const WORK: Record<string, LiveWork> = { 'item-1': { state: 'working' } }
const scope = effectScope()

beforeEach(() => {
  vi.useFakeTimers()
  setActivePinia(createPinia())
})
afterEach(() => {
  scope.stop()
  vi.useRealTimers()
})

async function pass(ms: number) {
  vi.advanceTimersByTime(ms)
  await nextTick()
}

it('takes the live work off five seconds after the stream is lost, and gives it back with it', async () => {
  const store = useLiveWorkStore()
  const live = scope.run(() => useLiveNow(() => WORK))
  const seen = () => [live?.liveLost.value, live?.liveNow.value]
  expect(seen()).toEqual([false, WORK])

  store.disconnect()
  await nextTick()
  await pass(4900)
  expect(seen()).toEqual([false, WORK])
  await pass(200)
  expect(seen()).toEqual([true, undefined])

  store.accept(liveFrame([]))
  await nextTick()
  await pass(1000)
  expect(seen()).toEqual([false, WORK])
})
