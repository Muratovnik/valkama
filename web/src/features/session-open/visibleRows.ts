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
