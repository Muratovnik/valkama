import { effectScope, nextTick, shallowRef } from 'vue'

/**
 * The far dash a view hands its lines: the dash of the zoom the camera rests at, stepped only
 * once the zoom has stayed put a moment, so no frame of a moving camera restyles the lines.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useRestingFarDash } from '@/widgets/work-item-graph/composables/useGraphFarDash.ts'

describe('the far dash a view hands its lines', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('steps 150 ms after the zoom last moved, not as it moves', async () => {
    const zoom = shallowRef(0.05)
    const scope = effectScope()
    const dash = scope.run(() => useRestingFarDash(() => zoom.value))
    expect(dash?.value).toBe(64)

    zoom.value = 0.03
    await nextTick()
    vi.advanceTimersByTime(100)
    zoom.value = 0.01
    await nextTick()
    vi.advanceTimersByTime(149)
    expect(dash?.value).toBe(64)

    vi.advanceTimersByTime(1)
    expect(dash?.value).toBe(256)
    scope.stop()
  })

  it('steps nothing once its view is gone', async () => {
    const zoom = shallowRef(0.05)
    const scope = effectScope()
    const dash = scope.run(() => useRestingFarDash(() => zoom.value))
    expect(dash?.value).toBe(64)
    zoom.value = 0.01
    await nextTick()
    scope.stop()
    expect(vi.getTimerCount()).toBe(0)
  })
})
