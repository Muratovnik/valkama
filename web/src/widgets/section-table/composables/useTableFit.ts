/**
 * How a table stands in its frame, decided by whether its columns fit the frame's width and never
 * by the window's: a section's table (`SectionTable`) and the tables a page draws in chart tables'
 * frames (`VolumesCommits`, `VolumesOutside`), every table in the box at one step, so tables of
 * one section keep alike headings. The tables are laid out at each step in turn and stand at the
 * first one where every column of each stands inside its frame, or every column of its core where
 * its headings mark one (`data-core="true"`): what follows the core, as the tokens by kind after
 * Analytics' change, is reached by the frame's scroll at any step. Judged by every column, a
 * table of tokens by kind fitted at no step, and its change stood past the side panel's frame
 * under its heading on two lines:
 *
 * - `one`: every heading on one line;
 * - `two`: the headings over figures on two lines, each such column at least 7em wide;
 * - `close`: as at `two`, with the figures closer together and what the page lets give way
 *   there, such as the words Analytics says in a figure's place, wrapping in the width the
 *   column's figures give them, for a page whose headings keep to two lines (`least` off);
 * - `least`: every column at the least that breaks no word — the headings over figures as narrow
 *   as their longest word, and what the page lets give way there, such as a goal's words in
 *   Volumes, which keep 11rem while the table has room for them and come down to their longest
 *   word where it has not.
 *
 * Where no step fits, the table takes the page's answer for that (`otherwise`): a table of
 * records read as words, and Volumes' work outside goals with each figure beside its category's
 * name, stands each record as a block of its own (`stack`), a table whose cells the page lets
 * wrap, the Analytics Model section's, has its headings as at `two` and those cells wrapped
 * (`wrap`). Another table of figures scrolls sideways with its names held at the start, at
 * `two` where `least` does not fit, or at `close` where the page takes no least and closer
 * figures bring the core nearer. The page's answer is taken without being laid out, since
 * nothing narrower follows it. Which step fits depends on
 * the words as much as on the frame — in Analytics «Ранее, 10 нояб., 00:00–14:30» over «Today» is
 * longer than the week's — so it is measured, never guessed from a width: a table of words
 * stacked by the width of a phone alone left «What was decided» past its frame at 1024 and 760,
 * and the goals of Volumes, held to their columns, left «Осталось ≈» past it at 1280.
 *
 * A box of more than one table, as the work outside goals by project and by label, stands them on
 * one set of columns: at the step they stand at, the first column of each, their names, takes the
 * width the widest of them takes there (`--table-names-inline-size` on each table, which
 * `chartTable.css` gives the column's heading), and the figures share the rest alike, since they
 * are the same columns under the same headings. Laid out by its own words, the labels' column stood
 * wider than the projects', and every category after it up to 25px off. Where the names' width
 * would push a table past its frame, each keeps its own.
 *
 * Each step is read in its own layout, and the browser paints the chosen one. The layout is read
 * as the box is drawn, before the browser lays that frame out: left to the first call of the
 * resize observer, which comes after it, a table that stacks counted as moved, 0.49 of a phone's
 * window for Agent decisions. It is read again when what the table holds changes (`holds`), when a
 * font arrives and when the box changes size.
 * A table of seven hundred rows took some 40 ms to lay out again, so a failed step's width is
 * cached. A step is retried once a wider frame brings the cached overflow within reach of the
 * headings. Each step applies the table's give before checking its core. A frame's new width that
 * leaves the step as it is lays nothing out, and while a panel's edge is dragged the table keeps
 * its step and chooses again once the edge is let go: a page's edge dragged past a long table laid
 * it out three times at each step of the pointer.
 */
import { ref, watch } from 'vue'
import type { Ref, WatchSource } from 'vue'

import { useResizeObserver } from '@vueuse/core'

import { atEdgeRest } from '@/shared/lib/movingEdge.ts'
import { useFontRevision } from '@/shared/lib/useFontRevision.ts'
import {
  CHART_TABLE_LEAST_SCROLL,
  chartHeadings,
  chartTableGave,
  fitChartTables,
} from '@/shared/ui/chartTableGive.ts'

/** The width the box's tables share for their names' column, set on each of them. */
const NAMES = '--table-names-inline-size'

/** A fold can take away the widest number without changing either the answer or its frame. */
const FIGURE = '--section-table-figure-size'

function treeFigures(table: HTMLTableElement) {
  return chartHeadings(table).filter((cell) => cell.dataset.numeric === 'true')
}

/** The steps a table is laid out at, narrowest last, its block layout (`stack`) and its cells
 * wrapped (`wrap`). */
export type TableFit = 'one' | 'two' | 'close' | 'least' | 'stack' | 'wrap'

/** The steps a table may stand at, in order, and what it does where none of them fits. */
export interface TableFitRule {
  otherwise: TableFit
  steps: readonly TableFit[]
}

/** A table and the frame it scrolls in. */
interface Framed {
  frame: HTMLElement
  table: HTMLTableElement
}

/**
 * How wide a table is up to the end of its core: the last heading marked `data-core="true"`, or
 * the whole table where none is marked. What stands after the core, as the tokens by kind after
 * Analytics' change, is reached by the frame's own scroll at every step, so it decides none.
 */
function coreWidth(table: HTMLTableElement) {
  const core = [...table.querySelectorAll<HTMLElement>('thead th[data-core="true"]')].at(-1)
  return core
    ? Math.round(core.getBoundingClientRect().right - table.getBoundingClientRect().left)
    : table.offsetWidth
}

export function useTableFit(
  box: Readonly<Ref<HTMLElement | null>>,
  holds: readonly WatchSource[],
  rule: () => TableFitRule,
) {
  const fit = ref<TableFit>('one')
  /**
   * How wide the table is at each step where it ran past its frame, which is then the least it
   * needs, until what it holds changes. Standing in its frame it fills it, which says nothing of
   * what it needs.
   */
  let needs: Partial<Record<TableFit, number>> = {}
  /** The frames' inner widths the last measure stood at, none before the first. */
  let widths: string | null = null
  const framesOf = (section: HTMLElement) => [
    ...section.querySelectorAll<HTMLElement>('.chart-table-frame'),
  ]
  const widthsOf = (frames: readonly HTMLElement[]) =>
    frames.map((frame) => frame.clientWidth).join(',')

  /** Lays the tables out at a step and reads whether each then stands in its frame's width. */
  function stands(section: HTMLElement, tables: readonly Framed[], at: TableFit) {
    fitTables(section, tables, at)
    let all = true
    for (const { frame, table } of tables) {
      const width = coreWidth(table)
      if (width <= frame.clientWidth) continue
      needs[at] = Math.max(needs[at] ?? 0, width)
      all = false
    }
    return all
  }

  /** Whether a step would still run past a frame with room for its headings to give. */
  const past = (tables: readonly Framed[], at: TableFit) =>
    tables.some(({ frame }) => (needs[at] ?? 0) - frame.offsetWidth >= CHART_TABLE_LEAST_SCROLL)

  function fitTables(section: HTMLElement, tables: readonly Framed[], at: TableFit) {
    section.dataset.fit = at
    for (const { table } of tables) table.style.removeProperty(NAMES)
    fitChartTables(tables)
    if (tables.length < 2 || at === 'stack') return

    const names = tables.map(
      ({ table }) => table.querySelector('th')?.getBoundingClientRect().width ?? 0,
    )
    const shared = `${Math.max(...names)}px`
    for (const { table } of tables) table.style.setProperty(NAMES, shared)
  }

  const tablesOf = (frames: readonly HTMLElement[]): Framed[] =>
    frames.flatMap((frame) => {
      const table = frame.querySelector('table')
      return table ? [{ frame, table }] : []
    })

  /**
   * Whether the table keeps its step at its frame's new width, read off the table as it stands:
   * it is inside its frame with nothing given, and each wider step is known to run past. Tables
   * on one set of columns share a width that follows the frame's, so they are laid out again.
   */
  function keeps(tables: readonly Framed[]) {
    const [only, ...others] = tables
    const at = rule().steps.indexOf(fit.value)
    if (!only || others.length > 0 || at < 0 || chartTableGave(only.frame)) return false
    if (coreWidth(only.table) > only.frame.clientWidth) return false
    return rule()
      .steps.slice(0, at)
      .every((step) => past(tables, step))
  }

  function measure() {
    const section = box.value
    if (!section) return
    const frames = framesOf(section)
    const tables = tablesOf(frames)
    if (!tables.length) return
    const figures =
      section.dataset.tree === 'true' ? tables.flatMap(({ table }) => treeFigures(table)) : []
    for (const cell of figures) cell.style.removeProperty(FIGURE)
    const { steps, otherwise } = rule()
    // Measure each step with the shared widths already applied.
    const accepted = steps.find((at) => !past(tables, at) && stands(section, tables, at))
    fit.value = accepted ?? otherwise
    if (!accepted) fitTables(section, tables, otherwise)
    if (fit.value !== 'stack') {
      // Read before writing. A change of data, fonts or frame lets the table choose again.
      const sizes = figures.map((cell) => cell.getBoundingClientRect().width)
      for (const [at, cell] of figures.entries()) cell.style.setProperty(FIGURE, `${sizes[at]}px`)
    }
    widths = widthsOf(frames)
  }

  /** Reads every step again: what the table holds changed, or the type it is set in. */
  function remeasure() {
    needs = {}
    measure()
  }

  /**
   * Reads the steps again once a frame's width changed. The box changing its height alone changes
   * no step: rows wrapping once the names gave a sliver (`chartTableGive.ts`) change it so, and
   * laid out again for that, the names would take their sliver back and the rows their height,
   * and the box change again.
   */
  function resized() {
    const section = box.value
    if (section && widths !== null) {
      const frames = framesOf(section)
      const now = widthsOf(frames)
      if (now === widths) return
      if (keeps(tablesOf(frames))) {
        widths = now
        return
      }
    }
    measure()
  }

  watch(box, remeasure, { flush: 'post' })
  useResizeObserver(box, atEdgeRest(resized))
  watch(useFontRevision(), remeasure, { flush: 'post' })
  watch([...holds], remeasure, { flush: 'post' })

  return fit
}
