/**
 * The marks of a find on the page: every match, and the current one apart. The registry of
 * highlights is one for the page, so a find that closes takes away only the marks it made itself:
 * a list left open with a term in a tab out of sight keeps none of another screen's.
 */

/** The names `base.css` styles the matches by. */
const MATCHES = 'find-match'
const CURRENT = 'find-current'

let painter: object | null = null

const highlights = () =>
  typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight === 'function'
    ? CSS.highlights
    : null

/** Marks these ranges for the find `owner` stands for, in place of any marks before them. */
export function paintFinds(owner: object, current: readonly Range[], others: readonly Range[]) {
  const registry = highlights()
  if (!registry) return
  painter = owner
  registry.set(MATCHES, new Highlight(...others))
  const mark = new Highlight(...current)
  // Over every match, wherever two would meet.
  mark.priority = 1
  registry.set(CURRENT, mark)
}

export function unpaintFinds(owner: object) {
  if (painter !== owner) return
  painter = null
  highlights()?.delete(MATCHES)
  highlights()?.delete(CURRENT)
}
