/** A point of a drawing, in its own units. */
interface PathPoint {
  x: number
  y: number
}

/** A coordinate to a hundredth of a unit, below any pixel a drawing here is shown at. */
const hundredth = (value: number) => Math.round(value * 100) / 100

/**
 * The SVG path of a line through `points` in order: a move to the first, then a straight line to
 * each next, `M 0 0 L 30 0 L 30 40`. A forecast's edges and a graph's routes are drawn by it.
 */
export const polylinePath = (points: readonly PathPoint[]) =>
  points.map(({ x, y }, index) => `${index ? 'L' : 'M'} ${hundredth(x)} ${hundredth(y)}`).join(' ')
