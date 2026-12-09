/**
 * A line's route as a spec measures it: the points its path is written with, the point of it
 * nearest a mark, and the middle of a set of measures.
 */

export interface Point {
  x: number
  y: number
}

/** The points of a path, in the units it is written in. */
export const pointsOf = (path: string): Point[] =>
  [...path.matchAll(/[ML] (\S+) (\S+)/gu)].map((found) => ({
    x: Number(found[1]),
    y: Number(found[2]),
  }))

/**
 * The point on the route nearest `point`: how far off it stands and how far along the route
 * that is, with the route's whole length.
 */
export function nearestOn(route: readonly Point[], point: Point) {
  let best = { off: Number.POSITIVE_INFINITY, along: 0 }
  let walked = 0
  for (const [index, to] of route.entries()) {
    const from = route[index - 1] ?? to
    const length = Math.hypot(to.x - from.x, to.y - from.y)
    const reach =
      ((point.x - from.x) * (to.x - from.x) + (point.y - from.y) * (to.y - from.y)) /
      Math.max(length ** 2, Number.MIN_VALUE)
    const share = Math.min(1, Math.max(0, reach))
    const off = Math.hypot(
      from.x + (to.x - from.x) * share - point.x,
      from.y + (to.y - from.y) * share - point.y,
    )
    best = off < best.off ? { off, along: walked + length * share } : best
    walked += length
  }
  return { ...best, length: walked }
}

/** The middle one of `values`. */
export const middleOf = (values: readonly number[]) =>
  [...values].sort((one, other) => one - other)[Math.floor(values.length / 2)] ?? 0

/**
 * The point `along` the route from its first point, its last past the end, with the way the
 * route runs there as a step of one unit (`dx`, `dy`), none past the end.
 */
export function pointAlong(
  route: readonly Point[],
  along: number,
): Point & { dx: number; dy: number } {
  let walked = 0
  for (const [index, to] of route.entries()) {
    const from = route[index - 1] ?? to
    const length = Math.hypot(to.x - from.x, to.y - from.y)
    if (length > 0 && walked + length >= along) {
      const share = (along - walked) / length
      return {
        x: from.x + (to.x - from.x) * share,
        y: from.y + (to.y - from.y) * share,
        dx: (to.x - from.x) / length,
        dy: (to.y - from.y) / length,
      }
    }
    walked += length
  }
  return { ...(route.at(-1) ?? { x: 0, y: 0 }), dx: 0, dy: 0 }
}
