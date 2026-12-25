import { effectScope, ref } from 'vue'

/** A conversation is shown once its log fills the room, and never kept back for long. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { useOpeningFill } from '@/features/session-open/useOpeningFill.ts'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

function opened(sizes: { clientHeight: number; scrollHeight: number }) {
  const scope = effectScope()
  const box = { ...sizes } as unknown as HTMLElement
  const fill = scope.run(() => useOpeningFill(ref(box)))
  if (!fill) throw new Error('no scope')
  fill.start()
  return { ...fill, scope }
}

it('waits for the next page while the log is shorter than its room', () => {
  const { filling, next } = opened({ clientHeight: 800, scrollHeight: 800 })
  next(true)
  expect(filling.value).toBe(true)
  next(false)
  expect(filling.value).toBe(false)
})

it('shows a log that fills its room though more of it is being read', () => {
  const { filling, next } = opened({ clientHeight: 800, scrollHeight: 1200 })
  next(true)
  expect(filling.value).toBe(false)
  // A later page read above the reader hides nothing again.
  next(true)
  expect(filling.value).toBe(false)
})

it('shows what there is after a second or so, however long the reads go on', () => {
  const { filling, next } = opened({ clientHeight: 800, scrollHeight: 800 })
  next(true)
  vi.advanceTimersByTime(1300)
  expect(filling.value).toBe(false)
})
