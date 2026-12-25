import type { Ref } from 'vue'

import type { Spot } from '@/shared/lib/glide.ts'

/** A point of the window, as a pointer or a finger names it. */
type Point = Pick<MouseEvent, 'clientX' | 'clientY'>

/** Where a held tile was let go: the state it goes to and what it stands over there. */
export interface TileDrop {
  /** The place on the window the tile was let go at. */
  from: Spot
  /** How many tiles the stack would have to draw for one that lands last in it, from one. */
  position: number
  state: string
  /** The tile that was under the pointer, over which this one stands until the space is read. */
  before?: string
}

/** The point an event of a press, a move or a release happened at. */
function pointOf(event?: Event): Point | null {
  if (event instanceof MouseEvent) return event
  if (typeof TouchEvent !== 'undefined' && event instanceof TouchEvent)
    return event.touches[0] ?? event.changedTouches[0] ?? null
  return null
}

const RELEASES = new Set(['mouseup', 'pointerup', 'touchend'])

/** The last place of a stack: over the head of its second part, if any. */
function lastPlace(stack: HTMLElement): number {
  const head = [...stack.children].findIndex((row) => row.classList.contains('stack-divider'))
  return head < 0 ? stack.children.length + 1 : head + 1
}

/**
 * Where a held tile would land, shown while it is held and read as it is let go.
 *
 * The order of work says where a tile stands in its new state, so no place among the tiles is
 * offered: a gap opened under the pointer promised one the next read took back. The whole
 * column or cell under the pointer is marked instead (`data-tile-drop`), a folded one too, and
 * only one the tile can go to: one that shares its `data-drop-group` and is not its own.
 */
export function useTileDrop(list: Ref<HTMLElement | null>) {
  /** Where the tile is held, from its own corner. */
  let grip: Spot = { left: 0, top: 0 }
  let marked: HTMLElement | null = null

  function surfaceAt({ clientX, clientY }: Point): HTMLElement | null {
    const own = list.value?.closest<HTMLElement>('[data-drop-group]')
    const under = document
      .elementFromPoint(clientX, clientY)
      ?.closest<HTMLElement>('[data-drop-group]')
    if (!own || !under || under === own) return null
    return under.dataset.dropGroup === own.dataset.dropGroup ? under : null
  }

  function mark(surface: HTMLElement | null) {
    if (surface === marked) return
    marked?.removeAttribute('data-tile-drop')
    surface?.setAttribute('data-tile-drop', '')
    marked = surface
  }

  function follow(event: Event) {
    const point = pointOf(event)
    if (point) mark(surfaceAt(point))
  }

  /** The tile was pressed: it is held by this point of it from now on. */
  function hold(tile: HTMLElement, press?: Event) {
    const point = pointOf(press)
    const { left, top } = tile.getBoundingClientRect()
    grip = point ? { left: point.clientX - left, top: point.clientY - top } : { left: 0, top: 0 }
  }

  function start(event?: Event) {
    window.addEventListener('pointermove', follow, { passive: true })
    if (event) follow(event)
  }

  function end() {
    window.removeEventListener('pointermove', follow)
    mark(null)
  }

  /** Where the tile was let go, or null where the release, or no release at all, moves nothing. */
  function dropAt(event?: Event): TileDrop | null {
    const point = event && RELEASES.has(event.type) ? pointOf(event) : null
    const surface = point && surfaceAt(point)
    const state = surface?.dataset.state
    if (!point || !surface || !state) return null
    const from = { left: point.clientX - grip.left, top: point.clientY - grip.top }
    const stack = surface.querySelector<HTMLElement>('.work-item-stack')
    if (!stack) return { from, position: 0, state }
    const before = [...stack.querySelectorAll<HTMLElement>(':scope > .stack-item')].find((tile) => {
      const { height, top } = tile.getBoundingClientRect()
      return top + height / 2 > point.clientY
    })
    return {
      before: before?.dataset.reference,
      from,
      position: stack.dataset.order === 'closing' ? 1 : lastPlace(stack),
      state,
    }
  }

  return { dropAt, end, hold, start }
}
