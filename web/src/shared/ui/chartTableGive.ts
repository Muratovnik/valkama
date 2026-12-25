/**
 * What a chart's table gives up so it never scrolls in its frame by a sliver (`ChartTable`). A
 * table is as wide as its columns' least: the name's longest word, each heading over figures at
 * its floor (`chartTable.css`), a note's longest word. Where those come to a few pixels more than
 * the frame, the frame scrolled by those few, short of anything a reader could reach that was not
 * in reach already: the period table of a section at 1024 pixels ran 5 to 18 pixels past its
 * frame, its note's last letters under the edge. So where the table runs past its frame by less
 * than the least target (`--period-reach`, 24px), the headings standing at their floor give the
 * difference between them (`--chart-table-give`), and the table fits; a table wider by more
 * scrolls, as one wider than its column does. What a column holds is never cut for it: a figure
 * keeps its line and a note its words, so a column held by them gives nothing.
 * A section table may mark core headings. When its trailing columns need a longer scroll,
 * the same small adjustment can bring its core into view. The trailing columns stay scrollable.
 *
 * What the headings cannot give, their columns held by their figures, the names' column gives
 * from its floor (`--chart-table-names-give`), which is room the names' least keeps and no word
 * needs: with scrollbars drawn, the context composition's table at 1024 in Russian ran 3px past
 * its frame, every heading over figures held by its figures, and the names at their least.
 * Where the names' longest word still holds the column, the cells give the remaining sliver
 * from their inline padding, down to the padding of a dense table. The two outside edges
 * can then give a little more without reducing the gap between a name and a number.
 *
 * It is measured, never guessed from the frame's width: which columns stand at their floor
 * depends on their words. The give is taken back and the table measured anew whenever the frame
 * or the table changes size, which a change of what the table holds does, and once a panel's edge
 * dragged beside it is let go. A table laid out at another step is laid out with none
 * (`useTableFit`).
 */
import type { Ref } from 'vue'
import { computed } from 'vue'

import { useResizeObserver } from '@vueuse/core'

import { atEdgeRest } from '@/shared/lib/movingEdge.ts'

/** The least sideways scroll that brings anything into reach: the least target, in px. */
export const CHART_TABLE_LEAST_SCROLL = 24

/** The property the headings over figures take their floor's give from. */
const GIVE = '--chart-table-give'

/** The property the names' column takes its floor's give from. */
const NAMES_GIVE = '--chart-table-names-give'

/** What each side of a cell's inline padding gives after the columns have given their floors. */
const PADDING_GIVE = '--chart-table-padding-give'

const EDGE_GIVE = '--chart-table-edge-give'
const GIVE_PROPERTIES = [GIVE, NAMES_GIVE, PADDING_GIVE, EDGE_GIVE] as const

/** Whether a frame's table gave something to stand inside it. */
export const chartTableGave = (frame: HTMLElement) =>
  GIVE_PROPERTIES.some((property) => frame.style.getPropertyValue(property) !== '')

/** Rounds a give up to a tenth of a pixel, so it never falls short of what it gives. */
const tenths = (px: number) => Math.ceil(px * 10) / 10

/** Whether a heading over figures stands at its floor: no wider than its least. */
function atFloor(cell: HTMLTableCellElement) {
  const least = Number.parseFloat(getComputedStyle(cell).minInlineSize) || 0
  return least > 0 && cell.getBoundingClientRect().width <= least + 0.5
}

/** The columns of the table itself, without the headings of any nested records. */
export const chartHeadings = (table: HTMLTableElement) => [
  ...table.querySelectorAll<HTMLTableCellElement>(':scope > thead > tr:first-child > th'),
]

/** A width the small adjustment can bring into view and the headings it can use. */
function giveTarget(frame: HTMLElement, table: HTMLTableElement) {
  const headings = chartHeadings(table)
  const wholePast = () => table.getBoundingClientRect().width - frame.clientWidth
  if (wholePast() < CHART_TABLE_LEAST_SCROLL) return { headings, pastOf: wholePast }
  let coreIndex = headings.length - 1
  while (coreIndex >= 0 && headings[coreIndex]?.dataset.core !== 'true') coreIndex -= 1
  const core = headings[coreIndex]
  if (!core) return null
  const pastOf = () =>
    core.getBoundingClientRect().right - table.getBoundingClientRect().left - frame.clientWidth
  return pastOf() < CHART_TABLE_LEAST_SCROLL
    ? { headings: headings.slice(0, coreIndex + 1), pastOf }
    : null
}

/**
 * Takes the give back and shares a small overflow among the headings at their floor.
 * For a table with a scrollable tail, measure only through its last core heading.
 * A column held wider by its figures or words gives nothing, so the remaining overflow
 * is shared again among the other headings, twice at most. The names' column then gives
 * the rest from its floor, and the cells' padding gives any remaining sliver.
 */
function fitChartTableGive(frame: HTMLElement, table: HTMLTableElement) {
  for (const property of GIVE_PROPERTIES) frame.style.removeProperty(property)
  const target = giveTarget(frame, table)
  if (!target) return
  const { headings, pastOf } = target
  let give = 0
  for (let round = 0; round < 3; round += 1) {
    const past = pastOf()
    if (past <= 0.5) return
    const floored = headings.filter((cell) => cell.dataset.numeric === 'true' && atFloor(cell))
    if (!floored.length) break
    give += tenths(past / floored.length)
    frame.style.setProperty(GIVE, `${give}px`)
  }
  const left = pastOf()
  if (left <= 0.5) return
  frame.style.setProperty(NAMES_GIVE, `${tenths(left)}px`)
  const remaining = pastOf()
  if (remaining <= 0.5) return
  frame.style.setProperty(PADDING_GIVE, `${tenths(remaining / 2)}px`)
  const edge = pastOf()
  if (edge > 0.5) frame.style.setProperty(EDGE_GIVE, `${tenths(edge / 2)}px`)
}

/** Fit stacked tables together, so their cells use the same floors and padding. */
export function fitChartTables(tables: readonly { frame: HTMLElement; table: HTMLTableElement }[]) {
  for (const { frame, table } of tables) fitChartTableGive(frame, table)
  if (tables.length < 2) return

  for (const property of GIVE_PROPERTIES) {
    const shared = Math.max(
      ...tables.map(({ frame }) => Number.parseFloat(frame.style.getPropertyValue(property)) || 0),
    )
    if (shared === 0) continue
    for (const { frame } of tables) frame.style.setProperty(property, `${shared}px`)
  }
}

/** A held name must leave room to read a complete column. Otherwise scroll it with the row. */
function fitRowNames(frame: HTMLElement, table: HTMLTableElement) {
  const [name, ...figures] = chartHeadings(table)
  const scrolls = frame.scrollWidth > frame.clientWidth
  const width = scrolls && name ? name.getBoundingClientRect().width : 0
  const room = frame.clientWidth - width
  const moves = scrolls && figures.some((cell) => cell.getBoundingClientRect().width > room + 0.5)
  frame.toggleAttribute('data-scroll-names', moves)
  frame.style.scrollPaddingInlineStart = moves || !width ? '' : `${width}px`
}

export function useChartTableGive(
  frame: Readonly<Ref<HTMLElement | null>>,
  fitInSection: () => boolean,
) {
  const table = computed(() => frame.value?.querySelector('table') ?? null)
  /** Whether the frame or the table changed size, and not a column's share alone. */
  let sized = false
  const fit = atEdgeRest(() => {
    const box = frame.value
    const grid = table.value
    if (!box || !grid) return
    if (sized && !fitInSection()) fitChartTableGive(box, grid)
    sized = false
    fitRowNames(box, grid)
  })

  useResizeObserver(
    // Columns can trade width without changing the table's overall size.
    computed(() => [frame.value, table.value, ...(table.value ? chartHeadings(table.value) : [])]),
    (changes) => {
      sized ||= changes.some(({ target }) => target === frame.value || target === table.value)
      fit()
    },
  )
}
