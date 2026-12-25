/**
 * A tile let go: what it would land in is marked while it is held, the state under the pointer is
 * what is asked for, and a release anywhere else asks for nothing.
 *
 * The drop library is a stand-in that keeps each stack's options, and a drop is its own events
 * with the element the browser would find under the pointer. Its real gestures are
 * `production-board-release.spec.ts`.
 */
import { createPinia, setActivePinia } from 'pinia'

import { flushPromises } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'

import { boardItem } from '../fixtures/board.ts'
import { board, live, tile } from '../support/workItemBoardHarness.ts'

type Board = ReturnType<typeof board>
interface StackEvents {
  onChoose: (event: object) => void
  onEnd: (event: object) => void
  onStart: (event: object) => void
}

/** Each stack's list and the options it gave the drop library, in mount order. */
const sortables = vi.hoisted(
  () => [] as { list: { value: HTMLElement | null }; options: StackEvents }[],
)
vi.mock('@vueuse/integrations/useSortable', () => ({
  useSortable: (list: (typeof sortables)[number]['list'], _items: unknown, options: object) => {
    sortables.push({ list, options: options as StackEvents })
    return { option: vi.fn() }
  },
}))

let under: Element | null = null
beforeEach(() => {
  localStorage.clear()
  setActivePinia(createPinia())
  under = null
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => under })
})

/** Takes a tile up. `over` moves the pointer to an element, `end` ends the drag by an event. */
function hold(wrapper: Board, reference: string) {
  const item = tile(wrapper, reference).element.closest('li')
  const sortable = sortables.find(({ list }) => list.value === item?.parentElement)
  if (!item || !sortable) throw new Error('Missing source stack')
  const { onChoose, onEnd, onStart } = sortable.options
  onChoose({ item, originalEvent: new PointerEvent('pointerdown') })
  onStart({ item, originalEvent: new PointerEvent('pointermove') })
  const end = (originalEvent: Event) => onEnd({ item, originalEvent })
  document.addEventListener('pointercancel', end, { once: true })
  return {
    end(event: Event) {
      document.removeEventListener('pointercancel', end)
      end(event)
    },
    over(element: Element) {
      under = element
      window.dispatchEvent(new PointerEvent('pointermove'))
    },
  }
}

const marked = () =>
  [...document.querySelectorAll<HTMLElement>('[data-tile-drop]')].map((each) => each.dataset.state)
/** The surface of a state in the row the tile stands in. */
function surface(wrapper: Board, reference: string, state: string) {
  const row = tile(wrapper, reference).element.closest('[data-board-row]')
  const found = row?.querySelector(`[data-drop-group][data-state="${state}"]`)
  if (!found) throw new Error('Missing destination')
  return found
}
const backlog = (wrapper: Board) =>
  wrapper
    .findAll('[data-state="backlog"] li[data-reference]')
    .map((li) => li.attributes('data-reference'))
const release = () => new PointerEvent('pointerup')

it.each(['none', 'goal'] as const)(
  'marks what the tile would land in and asks for that state on the release (%s)',
  (grouping) => {
    const wrapper = board({ grouping })
    const held = hold(wrapper, 'MAIN-11')
    const todo = surface(wrapper, 'MAIN-11', 'todo')
    held.over(todo)
    expect(marked()).toEqual(['todo'])
    // The tile stays where it stands: no place among the others is promised.
    expect(backlog(wrapper)).toEqual(['MAIN-10', 'MAIN-11', 'MAIN-12'])
    held.over(surface(wrapper, 'MAIN-11', 'backlog'))
    expect(marked()).toEqual([])
    held.over(todo)
    held.end(release())
    expect(marked()).toEqual([])
    expect(wrapper.emitted('place')).toEqual([[{ reference: 'MAIN-11', state: 'todo' }]])
    wrapper.unmount()
  },
)

it.each(['none', 'goal'] as const)('takes a tile into a folded column (%s)', async (grouping) => {
  const wrapper = board({ grouping })
  await wrapper.get('[data-column-fold]:is([aria-expanded="true"])').trigger('click')
  const folded = grouping === 'none' ? '.column-fold' : '.lane-folded'
  const held = hold(wrapper, 'MAIN-13')
  const strip = tile(wrapper, 'MAIN-13').element.closest('[data-board-row]')?.querySelector(folded)
  if (!strip) throw new Error('No column is folded')
  held.over(strip)
  expect(marked()).toEqual(['backlog'])
  held.end(release())
  expect(wrapper.emitted('place')).toEqual([[{ reference: 'MAIN-13', state: 'backlog' }]])
  wrapper.unmount()
})

it('stands the tile over the one it was let go on until the space is read', () => {
  const items = [1, 2, 3].map((at) => boardItem(100 + at, 'todo')).concat(boardItem(110))
  const wrapper = board({ items, spaceItems: items })
  for (const [index, li] of wrapper.findAll('[data-state="todo"] li[data-reference]').entries())
    vi.spyOn(li.element, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, index * 100, 80, 90),
    )
  const held = hold(wrapper, 'MAIN-110')
  under = surface(wrapper, 'MAIN-110', 'todo')
  held.end(new PointerEvent('pointerup', { clientY: 130 }))
  expect(wrapper.emitted('place')).toEqual([
    [{ before: 'MAIN-102', reference: 'MAIN-110', state: 'todo' }],
  ])
  wrapper.unmount()
})

it.each(['Escape', 'pointercancel', 'outside', 'blur', 'gap', 'another lane'] as const)(
  'asks for nothing on %s after passing another column',
  async (ending) => {
    const wrapper = board({ grouping: ending === 'another lane' ? 'goal' : 'none' })
    const opener = tile(wrapper, 'MAIN-11').element
    opener.focus()
    const held = hold(wrapper, 'MAIN-11')
    held.over(surface(wrapper, 'MAIN-11', 'todo'))
    const row = opener.closest('[data-board-row]')
    const cells = [...document.querySelectorAll('.lane-cell[data-state="todo"]')]
    const elsewhere = {
      'another lane': cells.find((cell) => !row?.contains(cell)),
      'gap': row,
      'outside': document.body,
    }
    const cancel = {
      Escape: () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })),
      blur: () => window.dispatchEvent(new Event('blur')),
      pointercancel: () => document.dispatchEvent(new PointerEvent('pointercancel')),
    }
    if (ending in cancel) cancel[ending as keyof typeof cancel]()
    else {
      const place = elsewhere[ending as keyof typeof elsewhere]
      if (!place) throw new Error('Nowhere to let go')
      held.over(place)
      held.end(release())
    }
    await flushPromises()
    expect(marked()).toEqual([])
    expect(wrapper.emitted('place')).toBeUndefined()
    expect(wrapper.emitted('open')).toBeUndefined()
    expect(backlog(wrapper)[1]).toBe('MAIN-11')
    expect(live(wrapper)).toBe('')
    if (ending === 'Escape') expect(document.activeElement).toBe(opener)
    wrapper.unmount()
  },
)

it('leaves the live confirmation blank until the move is settled', async () => {
  const wrapper = board()
  const held = hold(wrapper, 'MAIN-10')
  held.over(surface(wrapper, 'MAIN-10', 'todo'))
  held.end(release())
  await flushPromises()
  expect(live(wrapper)).toBe('')
  wrapper.unmount()
})
