/**
 * The part of the field in sight: the view in the field's units where the camera stands, that
 * view grown by its own size on every side for what a pan brings in, and whether a line or a
 * point stands in it; with no view yet, everything does.
 */
import { describe, expect, it } from 'vitest'

import { holds, inSight, sightOf, widened } from '@/widgets/work-item-graph/utils/graphSight.ts'

/** Right 600, then down 200. */
const bent = [
  { x: 0, y: 0 },
  { x: 600, y: 0 },
  { x: 600, y: 0 },
  { x: 600, y: 200 },
]

describe('the part of the field in sight', () => {
  it('is the view, in the field units, where the camera stands', () => {
    // A 1000 by 500 view at half size, the field moved 100 right and 50 down.
    expect(sightOf({ x: 100, y: 50, zoom: 0.5 }, { width: 1000, height: 500 })).toEqual({
      x: -200,
      y: -100,
      width: 2000,
      height: 1000,
    })
  })

  it('is none before the view has a size', () => {
    expect(sightOf({ x: 0, y: 0, zoom: 1 }, { width: 0, height: 0 })).toBeNull()
  })

  it('holds a line that crosses it, and not one wholly past it', () => {
    const sight = { x: 0, y: 0, width: 300, height: 100 }
    expect(inSight(bent, sight)).toBe(true)
    expect(
      inSight(
        bent.map((point) => ({ x: point.x, y: point.y + 500 })),
        sight,
      ),
    ).toBe(false)
    expect(inSight(bent, null)).toBe(true)
  })

  it('holds a point on its edge, and not one past it', () => {
    const sight = { x: 0, y: 0, width: 300, height: 100 }
    expect([
      holds(sight, { x: 300, y: 100 }),
      holds(sight, { x: 301, y: 50 }),
      holds(sight, { x: 150, y: -1 }),
      holds(null, { x: 9999, y: 9999 }),
    ]).toEqual([true, false, false, true])
  })
})

describe('the part a pan brings in', () => {
  it('is the sight grown by its own width and height on every side', () => {
    expect(widened({ x: 100, y: 50, width: 300, height: 100 })).toEqual({
      x: -200,
      y: -50,
      width: 900,
      height: 300,
    })
  })

  it('is none where there is no sight', () => {
    expect(widened(null)).toBeNull()
  })
})
