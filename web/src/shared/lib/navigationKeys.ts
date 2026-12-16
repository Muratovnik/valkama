/** The familiar, layout-independent keys for walking a focused collection. */
export const NAVIGATION_KEYS = {
  first: 'Home',
  last: 'End',
  next: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  pageDown: 'PageDown',
  pageUp: 'PageUp',
  open: 'Enter',
  previous: 'ArrowUp',
} as const

/** A horizontal walk before its caller decides whether an end stops, wraps or leaves the row. */
export function horizontalStep(at: number, count: number, key: string): number | undefined {
  return { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: count - 1 }[key]
}

/**
 * Where an arrow key takes the keyboard along a track's stretches, by index: the next or the one
 * before, Home and End to the first and the last. Null for a key that moves nothing, and at an end.
 */
export function nextStretch(count: number, at: number, key: string): number | null {
  const to = horizontalStep(at, count, key)
  return to === undefined || to < 0 || to >= count || to === at ? null : to
}
