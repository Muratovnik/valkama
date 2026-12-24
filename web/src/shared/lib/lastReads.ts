/**
 * What was read last, so that a thing opened again, or opened next, is shown at once from its last
 * answer while it is read anew, instead of an empty place that waits for the server.
 *
 * It holds the few answers a reader goes back and forth between, the longest unused going first,
 * and lives as long as the page. It is no source of truth: whoever shows an answer from here reads
 * the thing again at the same moment.
 */
const HELD = 24
const all = new Set<Map<string, unknown>>()

export interface LastReads<T> {
  forget: (key: string) => void
  keep: (key: string, answer: T) => void
  last: (key: string) => T | null
}

export function createLastReads<T>(): LastReads<T> {
  const answers = new Map<string, T>()
  all.add(answers)
  function keep(key: string, answer: T) {
    answers.delete(key)
    answers.set(key, answer)
    for (const oldest of answers.keys()) {
      if (answers.size <= HELD) break
      answers.delete(oldest)
    }
  }
  function last(key: string): T | null {
    const answer = answers.get(key)
    if (answer === undefined) return null
    keep(key, answer)
    return answer
  }
  return { forget: (key) => void answers.delete(key), keep, last }
}

/** Forgets every answer held, for a page that starts over. */
export function forgetLastReads() {
  for (const answers of all) answers.clear()
}
