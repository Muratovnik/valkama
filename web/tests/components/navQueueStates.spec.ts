import { createPinia, setActivePinia } from 'pinia'

import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { liveFrame, liveRow, liveSpace } from '../support/liveFrame.ts'
import { rail, unmountRails } from '../support/navRail.ts'

const EMPTY = 'Nobody is working right now'
beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
})
afterEach(() => {
  unmountRails()
  vi.useRealTimers()
})

function waiting(count: number) {
  return liveFrame([
    liveSpace(
      'MAIN',
      Array.from({ length: count }, (_, i) =>
        liveRow(`MAIN-${i + 1}`, { state: 'waiting', long: true }),
      ),
    ),
  ])
}

describe('queue availability', () => {
  it('distinguishes a first read, a disconnect and an empty first answer', async () => {
    vi.useFakeTimers()
    const { store, wrapper } = rail(null)
    const name = () => wrapper.get('.nav-entry-fold').attributes('aria-label')
    expect(name()).toBe('Live queue')
    await vi.advanceTimersByTimeAsync(800)
    expect(wrapper.text()).toContain('Loading')
    expect(wrapper.text()).not.toContain(EMPTY)
    store.disconnect()
    await flushPromises()
    expect(name()).toBe('Activity unavailable')
    expect(wrapper.text()).not.toContain(EMPTY)
    store.accept(liveFrame([]))
    await flushPromises()
    expect(name()).toBe('Live queue: 0')
    expect(wrapper.text()).toContain(EMPTY)
  })

  it('retires long-wait counts until a fresh frame arrives', async () => {
    const { store, wrapper } = rail(waiting(1))
    expect(wrapper.findAll('.nav-fold-toggle').map((button) => button.text())).toEqual([
      'Waiting 4 h or more · 1',
    ])
    store.disconnect()
    await flushPromises()
    expect(wrapper.findAll('.nav-fold-toggle').map((button) => button.text())).toEqual([
      '4 h+ · Activity unavailable',
    ])
    store.accept(waiting(2))
    await flushPromises()
    expect(wrapper.findAll('.nav-fold-toggle').map((button) => button.text())).toEqual([
      'Waiting 4 h or more · 2',
    ])
  })
})
