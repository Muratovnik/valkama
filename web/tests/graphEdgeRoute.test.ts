/**
 * A line's route as the field draws it: the whole route as one path, and a dashed line as
 * its straight runs, each carrying the dash on from where the runs before it end; far out,
 * where a dash of 4 units and its gap are under a pixel, a dash of 4 units doubled until it
 * is 2 to 4 pixels on the screen, stepped as the camera comes to rest.
 */
import { describe, expect, it } from 'vitest'

import {
  farDashAt,
  movingFarDash,
  routePath,
  routeRuns,
} from '@/widgets/work-item-graph/utils/graphEdgeRoute.ts'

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

describe('a far dash', () => {
  it('is none where a dash of 4 units and its gap make a pixel or more', () => {
    expect(farDashAt(1)).toBeUndefined()
    expect(farDashAt(1 / 8)).toBeUndefined()
  })

  it('is 4 units doubled until it is 2 to 4 pixels on the screen', () => {
    // 32 units at 0.124 are 3.97 pixels, at a sixteenth 2; 64 at 0.06 are 3.84; 256 at 0.01 are 2.56.
    expect(farDashAt(0.124)).toBe(32)
    expect(farDashAt(1 / 16)).toBe(32)
    expect(farDashAt(0.06)).toBe(64)
    expect(farDashAt(0.01)).toBe(256)
  })

  it('stays 2 to 4 pixels however far out', () => {
    const zooms = Array.from({ length: 200 }, (_, step) => 0.124 * 0.97 ** step)
    expect(zooms.at(-1)).toBeLessThan(0.001)
    for (const zoom of zooms) {
      const dash = farDashAt(zoom) ?? 0
      expect(Number.isInteger(Math.log2(dash / 4))).toBe(true)
      expect(dash * zoom).toBeGreaterThanOrEqual(2)
      expect(dash * zoom).toBeLessThan(4)
    }
  })
})

describe('a far dash while the camera moves', () => {
  it('is the dash of the zoom the camera rested at, and steps once it rests again', () => {
    // Rested at 0.05 with 64; on the way to 0.01, whose own dash is 256, it keeps 64.
    expect(movingFarDash(0.05, 0.05, 64)).toBe(64)
    expect(movingFarDash(0.01, 0.05, 64)).toBe(64)
    expect(movingFarDash(0.01, 0.01, 64)).toBe(256)
  })

  it('comes at once on the way out past an eighth, and is kept to the rest of the move', () => {
    // Rested at 0.5, where there is none; at 0.1 it is that zoom's own, 32.
    expect(movingFarDash(0.1, 0.5, undefined)).toBe(32)
    expect(movingFarDash(0.01, 0.5, 32)).toBe(32)
  })

  it('goes at once on the way in past an eighth', () => {
    expect(movingFarDash(0.2, 0.01, 256)).toBeUndefined()
  })
})
