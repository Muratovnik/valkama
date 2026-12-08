/**
 * What a section's table held to about the window's height (`SectionTable`'s `slack`), with the
 * page around it scrolling, does where it is only a little taller than that: a frame that would
 * scroll up and down by less than a row stands at its table's own height instead, so it either
 * scrolls by a row or more or does not scroll at all. Held to the height alone, a table of tasks
 * 1.4px taller than its frame scrolled by a pixel, past nothing a reader could reach: the room it
 * lacked is no row. A frame the page's layout gives its height exactly is not given it (`given`):
 * there the room would only move the sliver to the page.
 *
 * The frame's height is the window's less what stands over the table, and this adds the room of
 * its tallest row to it (`--section-table-slack` on the frame) while the table is shorter than
 * that; a table taller by a row or more keeps the height and scrolls. It is measured, never
 * guessed: the room is taken back and the frame read anew whenever the section changes size, which
 * a change of the window's height or of the table's does, and whenever what the table holds
 * changes (`holds`).
 */
import { watch } from 'vue'
import type { Ref, WatchSource } from 'vue'

import { useResizeObserver } from '@vueuse/core'

/** The property the frame's height takes the room it is given past its hold from. */
const SLACK = '--section-table-slack'

/** The height of the tallest of the table's rows, or as soon as one is taller than `past`. */
function rowOver(table: HTMLTableElement, past: number) {
  let tallest = 0
  for (const body of table.tBodies)
    for (const row of body.rows) {
      tallest = Math.max(tallest, row.getBoundingClientRect().height)
      if (tallest > past) return tallest
    }
  return tallest
}

export function useHeldHeight(
  box: Readonly<Ref<HTMLElement | null>>,
  holds: readonly WatchSource[],
  given: () => boolean,
) {
  function fit() {
    const frame = box.value?.querySelector<HTMLElement>('[data-region="table-frame"]')
    const table = frame?.querySelector('table')
    if (!frame || !table) return
    frame.style.removeProperty(SLACK)
    if (!given()) return
    const past = frame.scrollHeight - frame.clientHeight
    if (past <= 0) return
    const row = rowOver(table, past)
    if (row > past) frame.style.setProperty(SLACK, `${Math.ceil(row)}px`)
  }

  useResizeObserver(box, fit)
  watch([...holds], fit, { flush: 'post' })
}
