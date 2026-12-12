import { nextTick } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import TimelineAxis from '@/shared/ui/TimelineAxis.vue'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('reconsiders axis words when their rendered font makes them overlap', async () => {
  const first = '03 нояб., 12:00'
  const second = '04 нояб., 12:00'
  const observed = new Set<string>()
  const resize = vi.fn<() => void>()
  class Observer {
    constructor(callback: () => void) {
      resize.mockImplementation(callback)
    }

    observe(target: Element) {
      observed.add(target.textContent ?? '')
    }

    disconnect() {
      observed.clear()
    }
  }
  vi.stubGlobal('ResizeObserver', Observer)

  // The fallback face leaves a 12 px gap. The loaded face would overlap by 2 px.
  let wordWidth = 52
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return new DOMRect(
      0,
      0,
      this.textContent === first || this.textContent === second ? wordWidth : 8,
      16,
    )
  })

  const axis = mount(TimelineAxis, {
    props: {
      folds: [],
      ticks: [
        { at: 1, day: true, text: first, x: 40 },
        { at: 2, day: true, text: second, x: 104 },
      ],
      width: 180,
    },
  })
  await flushPromises()
  const shown = () => axis.findAll('[data-key]').map((tick) => tick.text())
  expect(shown()).toEqual([first, second])
  expect(observed.has(first)).toBe(true)
  expect(observed.has(second)).toBe(true)

  wordWidth = 66
  resize()
  await nextTick()
  expect(shown()).toEqual([first])
  axis.unmount()
})
