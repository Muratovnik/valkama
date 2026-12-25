import type { Ref } from 'vue'

import { useEventListener, useMutationObserver, useResizeObserver } from '@vueuse/core'

/** How far the page is held scrolled, which `HomePage` keeps its content tall enough for. */
const HELD = '--held-scroll'

/**
 * Keeps the row under the pointer where it is while rows come and go around it, so that a press
 * opens the row it was meant for: the page scrolls by as much as the row moved, before the next
 * frame. A page with nothing left to scroll by grows for it, and gives that room back as the
 * reader scrolls up. Rows read with no pointer on them the browser holds itself, by its scroll
 * anchoring, which rests while a row is held here: the two together moved the page twice.
 */
export function useHeldRow(
  page: Readonly<Ref<HTMLElement | null>>,
  content: Readonly<Ref<HTMLElement | null>>,
) {
  /** The row and where it stands in the page's content, which scrolling does not change. */
  let held: { at: number; row: HTMLElement } | null = null
  let room = 0

  const placeOf = (row: HTMLElement, box: HTMLElement) =>
    row.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop
  function take(row: HTMLElement | null) {
    const box = page.value
    held = row && box ? { at: placeOf(row, box), row } : null
    if (box) box.style.overflowAnchor = held ? 'none' : ''
  }
  function keepRoom(scroll: number) {
    room = Math.ceil(scroll)
    content.value?.style.setProperty(HELD, `${room}px`)
  }
  function hold() {
    const box = page.value
    // A page put out of sight, by a card opened over it, has no place to keep.
    if (!box?.clientHeight || !held?.row.isConnected) {
      take(null)
      return
    }
    const wanted = box.scrollTop + placeOf(held.row, box) - held.at
    if (wanted === box.scrollTop) return
    if (wanted > box.scrollTop) keepRoom(wanted)
    box.scrollTop = wanted
    take(held.row)
  }

  // A pointer that has not moved chose no row: one resting where the page opens would scroll it
  // from its top as the blocks above come in. A finger that has let go points at nothing.
  useEventListener(page, 'pointermove', ({ pointerType, target }) => {
    const row = pointerType !== 'touch' && target instanceof Element ? target.closest('li') : null
    if (row !== (held?.row ?? null)) take(row)
  })
  useEventListener(page, 'pointerleave', () => take(null))
  useEventListener(
    page,
    'scroll',
    () => {
      if (page.value && page.value.scrollTop < room) keepRoom(page.value.scrollTop)
    },
    { passive: true },
  )
  useMutationObserver(content, hold, { characterData: true, childList: true, subtree: true })
  // Another width moves every row, and the reader asked for that.
  useResizeObserver(content, () => take(held?.row ?? null))
}
