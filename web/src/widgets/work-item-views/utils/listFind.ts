/**
 * The list's own find: what a typed term matches in a row's words, the order of
 * the matches, and which one stays current while the list changes under it.
 *
 * A long list keeps only its window in the page (`useWindowRows.ts`), so the
 * browser's find reached the rows drawn and nothing else. This find reads the
 * words every row of the list prints, as it prints them, whether it is drawn or
 * not; the page is only where its matches are marked (`listFindRanges.ts`).
 *
 * A term matches as every search of the interface matches, by the text
 * `shared/lib/textFold.ts` folds.
 */

/** Where a folded `term` starts in a folded text, each match after the last one's end. */
export function occurrences(text: string, term: string): number[] {
  const found: number[] = []
  if (!term) return found
  for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, at + term.length))
    found.push(at)
  return found
}

/** One match: the row it is in, by id and place in the list, and which of the row's it is. */
export interface ListMatch {
  id: string
  /** Its order among the row's own matches. */
  nth: number
  /** The row's place in the list. */
  place: number
}

/**
 * Every match in the list, in the list's order: row by row, and in a row as its
 * words read. `rows` hold each row's folded words, in the list's order.
 */
export function listMatches(
  rows: readonly { id: string; text: string }[],
  term: string,
): ListMatch[] {
  if (!term) return []
  const matches: ListMatch[] = []
  for (const [place, { id, text }] of rows.entries()) {
    const count = occurrences(text, term).length
    for (let nth = 0; nth < count; nth += 1) matches.push({ id, nth, place })
  }
  return matches
}

/** The first match at or after a place in the list, round to the first; -1 with none. */
export function firstFrom(matches: readonly ListMatch[], place: number): number {
  if (!matches.length) return -1
  const at = matches.findIndex((match) => match.place >= place)
  return at < 0 ? 0 : at
}

/**
 * Which match stays current once the matches change, under a new term or a list
 * that changed: the current row's own, at its order among them or its last, while
 * the row still matches; otherwise the first at or after `from`, the place the
 * current row stands or stood at. -1 with no match.
 */
export function keptMatch(
  matches: readonly ListMatch[],
  current: Pick<ListMatch, 'id' | 'nth'> | null,
  from: number,
): number {
  if (current) {
    const first = matches.findIndex((match) => match.id === current.id)
    if (first >= 0) {
      let at = first
      while (at - first < current.nth && matches[at + 1]?.id === current.id) at += 1
      return at
    }
  }
  return firstFrom(matches, from)
}

/** The match `by` steps from `at`, round past either end. */
export function stepMatch(count: number, at: number, by: 1 | -1): number {
  if (!count) return -1
  if (at < 0) return by > 0 ? 0 : count - 1
  return (at + by + count) % count
}
