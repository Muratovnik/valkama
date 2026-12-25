/** What every find of the interface shares: where a term stands in a text, and a step round. */

/** Where a folded `term` starts in a folded text, each match after the last one's end. */
export function occurrences(text: string, term: string): number[] {
  const found: number[] = []
  if (!term) return found
  for (let at = text.indexOf(term); at >= 0; at = text.indexOf(term, at + term.length))
    found.push(at)
  return found
}

/** The match `by` steps from `at`, round past either end. */
export function stepMatch(count: number, at: number, by: 1 | -1): number {
  if (!count) return -1
  if (at < 0) return by > 0 ? 0 : count - 1
  return (at + by + count) % count
}
