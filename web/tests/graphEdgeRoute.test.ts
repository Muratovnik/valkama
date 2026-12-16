/**
 * A line's route as the field draws it: the whole route as one path, and a dashed line as
 * its straight runs, each carrying the dash on from where the runs before it end; far out,
 * where a dash of 4 units and its gap are under a pixel, a dash of 4 units taken four times
 * until it is 2 to 8 pixels on the screen.
 */
import { describe, expect, it } from 'vitest'

import { farDashAt, routeRuns } from '@/widgets/work-item-graph/utils/graphEdgeRoute.ts'

import { polylinePath } from '@/shared/ui/polylinePath.ts'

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
    expect(polylinePath(bent.slice(0, 3))).toBe('M 0 0 L 30 0 L 30 40')
    // To a hundredth of a unit, under any pixel the field is drawn at.
    expect(polylinePath([{ x: 1 / 3, y: 12.3456 }])).toBe('M 0.33 12.35')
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

describe('a far dash', () => {
  it('is none where a dash of 4 units and its gap make a pixel or more', () => {
    expect(farDashAt(1)).toBeUndefined()
    expect(farDashAt(1 / 8)).toBeUndefined()
  })

  it('is 4 units taken four times until it is 2 to 8 pixels on the screen', () => {
    // 64 units at 0.124 are 7.94 pixels, at a sixteenth 4, at a thirty-second 2; 256 at 0.03
    // are 7.68 and at 0.01 2.56; 1024 at 0.007 are 7.17.
    expect(farDashAt(0.124)).toBe(64)
    expect(farDashAt(1 / 16)).toBe(64)
    expect(farDashAt(1 / 32)).toBe(64)
    expect(farDashAt(0.03)).toBe(256)
    expect(farDashAt(0.01)).toBe(256)
    expect(farDashAt(0.007)).toBe(1024)
  })

  it('stays 2 to 8 pixels however far out', () => {
    const zooms = Array.from({ length: 200 }, (_, step) => 0.124 * 0.97 ** step)
    expect(zooms.at(-1)).toBeLessThan(0.001)
    for (const zoom of zooms) {
      const dash = farDashAt(zoom) ?? 0
      expect(Number.isInteger(Math.log2(dash / 4) / 2)).toBe(true)
      expect(dash * zoom).toBeGreaterThanOrEqual(2)
      expect(dash * zoom).toBeLessThan(8)
    }
  })
})
