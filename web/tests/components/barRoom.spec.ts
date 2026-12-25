import { defineComponent, h, nextTick, ref, shallowRef, watch } from 'vue'

/**
 * What a period bar's line gives up as its width alone changes (`useBarRoom`), against a line that
 * needs less with each part given up. The oracle is the composable's own rule: a part is given up
 * only where the line with every part before it given up still runs past its end, and comes back as
 * soon as there is room for it.
 */
import { mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import { useBarRoom } from '@/widgets/period-bar/composables/useBarRoom.ts'

import { draggedEdge } from './draggedEdge.ts'

/** The width the line needs with none, one and both of its parts given up. */
const NEEDS = [500, 400, 300] as const

/** Lets the line give up or take back every part it has. */
const settle = async () => {
  for (let turn = 0; turn < 12; turn += 1) await nextTick()
}

function mountLine(start: number) {
  const reports: (() => void)[] = []
  vi.stubGlobal(
    'ResizeObserver',
    class {
      readonly report: ResizeObserverCallback
      constructor(report: ResizeObserverCallback) {
        this.report = report
      }
      observe() {
        reports.push(() => this.report([], this as unknown as ResizeObserver))
      }
      unobserve() {}
      disconnect() {}
    },
  )
  let width = start
  const changes: string[] = []
  const Line = defineComponent({
    setup() {
      const line = shallowRef<HTMLElement | null>(null)
      const room = useBarRoom({
        holds: [],
        last: () => null,
        line,
        narrow: () => false,
        observed: [line],
        order: () => ['words', 'gaps'],
      })
      const given = ref('')
      const read = () => ['words', 'gaps'].filter((part) => room.gave(part)).join(' ')
      watch(
        read,
        (now) => {
          given.value = now
          changes.push(now)
        },
        { flush: 'sync', immediate: true },
      )
      return () => h('div', { 'ref': line, 'data-given': given.value })
    },
  })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width)
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (
    this: HTMLElement,
  ) {
    const parts = (this.dataset.given ?? '').split(' ').filter(Boolean).length
    return Math.max(width, NEEDS[parts] ?? 0)
  })
  const wrapper = mount(Line)
  return {
    changes,
    given: () => wrapper.attributes('data-given'),
    /** Gives the line a width, as a panel's edge does, and lets it answer. */
    async stand(at: number) {
      width = at
      changes.length = 0
      for (const report of reports) report()
      await settle()
    },
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('gives a part up once a narrower line needs it, and takes it back once a wider one holds it', async () => {
  const line = mountLine(600)
  await settle()
  expect(line.given()).toBe('')
  await line.stand(450)
  expect(line.given()).toBe('words')
  await line.stand(320)
  expect(line.given()).toBe('words gaps')
  await line.stand(410)
  expect(line.given()).toBe('words')
  await line.stand(520)
  expect(line.given()).toBe('')
})

it('does not lay the line out anew for a width that changes nothing', async () => {
  const line = mountLine(450)
  await settle()
  expect(line.given()).toBe('words')
  // Narrower and still enough: the words given up do not come back even between two frames.
  await line.stand(420)
  expect(line.changes).toEqual([])
  expect(line.given()).toBe('words')
})

it('gives up what a dragged edge leaves no room for, and takes it back once the edge is let go', async () => {
  const line = mountLine(600)
  await settle()
  const edge = draggedEdge()
  await edge.hold(true)
  await line.stand(320)
  expect(line.given()).toBe('words gaps')
  await line.stand(520)
  expect(line.changes).toEqual([])
  await edge.hold(false)
  await settle()
  expect(line.given()).toBe('')
  edge.remove()
})
