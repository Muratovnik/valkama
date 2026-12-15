/**
 * The rows a list draws in its first frame, and the rest right after it.
 *
 * Opening a list of a few hundred rows drew, styled and laid out all of them
 * before anything showed, and most are below the fold. So the first frame holds
 * what fills the list's height, and the next task draws every other row. A list
 * long enough to draw only its window (`useWindowRows.ts`) is not staged.
 *
 * The rest arriving would move the columns, so the first frame also holds the
 * row with the widest value of each column, collapsed (`widestRows.ts`). A
 * scroll cannot outrun the rows, because the table ends where the drawn rows
 * end until the rest are there.
 *
 * Only the first drawing is staged. Where nothing lays the page out, or the rows
 * change meanwhile, every row is drawn at once.
 */
import { computed, onScopeDispose, shallowRef, watch } from 'vue'

import { widestRows } from '@/shared/ui/widestRows.ts'
import type { WidthColumn } from '@/shared/ui/widestRows.ts'

/** A row's height is never less than this, so this many fill any height. */
const SHORTEST_ROW = 36
/** Rows beyond the fold, so a first scroll does not reach the table's end. */
const BEYOND_THE_FOLD = 12

const nothing = () => {}

interface StagedRows<Row> {
  columns: readonly WidthColumn<Row>[]
  /** The element that scrolls the rows; its height says how many fill it. */
  root: () => HTMLElement | null
  rows: () => readonly Row[]
  /** An entering surface can still be transparent when the first frame comes. */
  visible?: () => boolean
}

export function useStagedRows<Row>({ columns, root, rows, visible }: StagedRows<Row>) {
  /** The rows of the first frame, for as long as there is one. */
  const staged = shallowRef<{ all: readonly Row[]; first: readonly Row[]; held: Set<Row> } | null>(
    null,
  )
  let cancel = nothing

  function settle() {
    cancel()
    cancel = nothing
    staged.value = null
  }

  /** Draw the first frame, and the rest once it has been painted. */
  function stage() {
    const all = rows()
    const height = root()?.clientHeight ?? 0
    const shown = Math.ceil(height / SHORTEST_ROW) + BEYOND_THE_FOLD
    const held = height > 0 && all.length > shown ? widestRows(all, columns, shown) : null
    if (!held) return
    staged.value = { all, first: all.slice(0, shown), held }
    let done = false
    const finish = () => {
      if (!done) settle()
      done = true
    }
    const afterPaint = () => {
      if (done) return
      if (visible && !visible()) frame = requestAnimationFrame(afterPaint)
      else setTimeout(finish)
    }
    let frame = requestAnimationFrame(afterPaint)
    // A window out of sight has no frames, and its rows are drawn all the same.
    const late = setTimeout(finish, 250)
    cancel = () => {
      done = true
      cancelAnimationFrame(frame)
      clearTimeout(late)
    }
  }

  // The rows changed before the rest were drawn: they are all drawn now.
  watch(rows, (all) => {
    if (staged.value && all !== staged.value.all) settle()
  })
  onScopeDispose(() => cancel())

  return {
    /** A row in the first frame only for its widths. */
    held: (row: Row) => staged.value?.held.has(row) ?? false,
    rows: computed(() => {
      const now = staged.value
      return now ? [...now.first, ...now.held] : rows()
    }),
    /** Draw every row at once when a command needs to move to one. */
    showAll: settle,
    stage,
  }
}
