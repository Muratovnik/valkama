/**
 * The first row that ends below `edge`. A conversation can be long, so it is found by halves,
 * without measuring the whole list.
 */
export function firstVisible(rows: HTMLCollection, edge: number) {
  let start = 0
  let end = rows.length
  while (start < end) {
    const mid = Math.floor((start + end) / 2)
    if (rows[mid].getBoundingClientRect().bottom <= edge) start = mid + 1
    else end = mid
  }
  const row = rows.item(start)
  return row instanceof HTMLElement ? row : null
}

/** Where an entry stands in the journal: the server names it by its line's byte and its part. */
export function entryPlace(id: string) {
  const [line, part] = id.split('.').map(Number)
  return line * 1000 + part
}

const idOf = ({ dataset }: HTMLElement) => dataset.transcriptEntry ?? dataset.transcriptGroup

/** The first and the last entry on screen, or the runs they are folded in. */
export function visibleEdges(
  feed: HTMLElement | null,
  list: HTMLElement | null,
): readonly [string, string] | null {
  const rows = list?.children
  if (!feed?.clientHeight || !rows?.length) return null
  const { top, bottom } = feed.getBoundingClientRect()
  const end = rows[rows.length - 1] as HTMLElement
  const first = firstVisible(rows, top) ?? end
  let last = firstVisible(rows, bottom) ?? end
  if (last !== first && last.getBoundingClientRect().top >= bottom)
    last = (last.previousElementSibling as HTMLElement | null) ?? last
  const seen = [idOf(first), idOf(last)]
  return seen[0] && seen[1] ? [seen[0], seen[1]] : null
}
