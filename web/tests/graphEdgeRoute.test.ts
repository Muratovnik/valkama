/**
 * A line's route as the field draws it: the whole route as one path, and a dashed line as
 * its straight runs, each carrying the dash on from where the runs before it end.
 */
import { describe, expect, it } from 'vitest'

import { routePath, routeRuns } from '@/widgets/work-item-graph/utils/graphEdgeRoute.ts'

/** Right 30, down 40, a bend point given twice, then left 20. */
const bent = [
  { x: 0, y: 0 },
  { x: 30, y: 0 },
  { x: 30, y: 40 },
  { x: 30, y: 40 },
  { x: 10, y: 40 },
]

describe('a route', () => {
  it('is one path through every point', () => {
    expect(routePath(bent.slice(0, 3))).toBe('M 0 0 L 30 0 L 30 40')
  })

  it('splits into straight runs, each starting its dash where the runs before it end', () => {
    expect(routeRuns(bent)).toEqual([
      { d: 'M 0 0 L 30 0', from: 0 },
      { d: 'M 30 0 L 30 40', from: 30 },
      { d: 'M 30 40 L 10 40', from: 70 },
    ])
  })

  it('has no run with fewer than two points', () => {
    expect(routeRuns([{ x: 5, y: 5 }])).toEqual([])
    expect(routeRuns([])).toEqual([])
  })
})
