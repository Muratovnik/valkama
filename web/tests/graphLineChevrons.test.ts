/**
 * Chevrons along a line, held to the rule `DESIGN.md` sets: one every 200 pixels on the screen,
 * the first 100 pixels from the line's source, each pointing toward its target with arms
 * reaching 5 pixels back and 5 across; a line under 200 pixels on the screen carries none;
 * only those in sight are drawn, where the same spacing from the source puts them; and none
 * where another line runs within 7 pixels of its point.
 */
import { describe, expect, it } from 'vitest'

import { lineChevronsOf } from '@/widgets/work-item-graph/utils/graphLineChevrons.ts'

/** Right 600, then down 200: 800 units long. */
const bent = [
  { x: 0, y: 0 },
  { x: 600, y: 0 },
  { x: 600, y: 0 },
  { x: 600, y: 200 },
]

/** Each chevron of a path: its point and the ends of its two arms. */
function chevronsIn(path: string) {
  const chevron = /M (\S+) (\S+) L (\S+) (\S+) L (\S+) (\S+)/gu
  return [...path.matchAll(chevron)].map((found) => {
    const [, ax, ay, tx, ty, bx, by] = found.map(Number)
    return {
      tip: { x: tx, y: ty },
      arms: [
        { x: ax, y: ay },
        { x: bx, y: by },
      ],
    }
  })
}

describe('chevrons along a line', () => {
  it('stand every 200 pixels from 100 in, pointing the way the line runs through its bend', () => {
    // At a scale of 1 the line is 800 pixels: chevrons at 100, 300 and 500 along its first run,
    // and at 700, 100 down its second.
    expect(chevronsIn(lineChevronsOf(bent, 1, null))).toEqual([
      {
        tip: { x: 100, y: 0 },
        arms: [
          { x: 95, y: 5 },
          { x: 95, y: -5 },
        ],
      },
      {
        tip: { x: 300, y: 0 },
        arms: [
          { x: 295, y: 5 },
          { x: 295, y: -5 },
        ],
      },
      {
        tip: { x: 500, y: 0 },
        arms: [
          { x: 495, y: 5 },
          { x: 495, y: -5 },
        ],
      },
      {
        tip: { x: 600, y: 100 },
        arms: [
          { x: 595, y: 95 },
          { x: 605, y: 95 },
        ],
      },
    ])
  })

  it('keep their spacing and size on the screen far out', () => {
    // At a scale of 4 the line is 200 pixels: one chevron, 100 pixels in, its arms 20 units.
    expect(chevronsIn(lineChevronsOf(bent, 4, null))).toEqual([
      {
        tip: { x: 400, y: 0 },
        arms: [
          { x: 380, y: 20 },
          { x: 380, y: -20 },
        ],
      },
    ])
  })

  it('are none on a line under 200 pixels on the screen, or with no scale', () => {
    // At a scale of 5 the line is 160 pixels.
    expect([
      lineChevronsOf(bent, 5, null),
      lineChevronsOf(bent, 0, null),
      lineChevronsOf(bent, Number.NaN, null),
      lineChevronsOf([], 1, null),
    ]).toEqual(['', '', '', ''])
  })

  it('are drawn only in sight, each where it stands without one', () => {
    const sight = { x: 0, y: -50, width: 350, height: 100 }
    expect(chevronsIn(lineChevronsOf(bent, 1, sight)).map((chevron) => chevron.tip)).toEqual([
      { x: 100, y: 0 },
      { x: 300, y: 0 },
    ])
    expect(lineChevronsOf(bent, 1, { x: 2000, y: 2000, width: 100, height: 100 })).toBe('')
  })

  it('are left out where another line runs within 7 pixels of the point, the rest where they stand', () => {
    const asked: number[] = []
    const crowded = (point: { x: number; y: number }, reach: number) => {
      asked.push(reach)
      return point.x !== 300
    }
    expect(
      chevronsIn(lineChevronsOf(bent, 1, null, crowded)).map((chevron) => chevron.tip),
    ).toEqual([
      { x: 100, y: 0 },
      { x: 500, y: 0 },
      { x: 600, y: 100 },
    ])
    // At a scale of 2 the same 7 pixels are 14 units.
    lineChevronsOf(bent, 2, null, crowded)
    expect(asked).toEqual([7, 7, 7, 7, 14, 14])
  })
})
