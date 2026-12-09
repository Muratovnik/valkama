/**
 * Chevrons along a line, held to the rule `DESIGN.md` sets: one every 200 pixels on the screen,
 * the first 100 pixels from the line's source, each pointing toward its target with arms
 * reaching 5 pixels back and 5 across; a line under 200 pixels on the screen carries none;
 * only those in sight are drawn, where the same spacing from the source puts them; none
 * where another line runs within 10 pixels of its point, and none whose arms come within 5
 * pixels of a chevron that stands on an earlier line with no card in hand; and every one on a
 * line of the card in hand, whose neighbours' chevrons give way to it and no others change.
 */
import { describe, expect, it } from 'vitest'

import {
  chevronClearReach,
  chevronStands,
  lineChevronsOf,
} from '@/widgets/work-item-graph/utils/graphLineChevrons.ts'
import { lineCrowdOf } from '@/widgets/work-item-graph/utils/graphLineReach.ts'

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

  it('are left out where another line runs near the point, the rest where they stand', () => {
    expect(
      chevronsIn(lineChevronsOf(bent, 1, null, (point) => point.x !== 300)).map(
        (chevron) => chevron.tip,
      ),
    ).toEqual([
      { x: 100, y: 0 },
      { x: 500, y: 0 },
      { x: 600, y: 100 },
    ])
  })

  it('count a line as near within 10 pixels at the zoom itself, not at the step the marks keep', () => {
    expect(chevronClearReach(1)).toBe(10)
    expect(chevronClearReach(0.5)).toBe(20)
    // At 0.2 the marks' step is 2^(9/4) units a pixel, 4.76: its 10 pixels would be 9.51 on the screen.
    expect(chevronClearReach(0.2)).toBeCloseTo(50, 9)
  })
})

/** A straight line `id` right along `y` from `x` to 800, from card `<id>-from` to `<id>-to`. */
const along = (id: string, y: number, x = 0) => ({
  id,
  source: `${id}-from`,
  target: `${id}-to`,
  points: [
    { x, y },
    { x: 800, y },
  ],
})

/** How many chevrons each of `lines` draws at a scale and zoom of 1, while `chosen` is in hand. */
function drawn(lines: ReturnType<typeof along>[], chosen: string | null = null) {
  const crowd = lineCrowdOf(lines)
  return Object.fromEntries(
    lines.map((line) => [
      line.id,
      chevronsIn(
        lineChevronsOf(
          line.points,
          1,
          null,
          chevronStands(crowd, line, { chosen, scale: 1, zoom: 1 }),
        ),
      ).length,
    ]),
  )
}

describe('chevrons of lines side by side', () => {
  it('stand on both where their arms keep 5 pixels apart, on the earlier alone where they would not', () => {
    // 15 apart, the arms' ends stand 5 apart; 12 apart, 2: more than the 10 to the line, both times.
    expect(drawn([along('a', 0), along('b', 15)])).toEqual({ a: 4, b: 4 })
    expect(drawn([along('a', 0), along('b', 12)])).toEqual({ a: 4, b: 0 })
    // The lines' order, not the order they are drawn in, says which gives way.
    expect(drawn([along('b', 12), along('a', 0)])).toEqual({ b: 0, a: 4 })
  })

  it('stand on both where the lines run close but their chevrons do not', () => {
    // Begun 100 further on, the second line's chevrons stand halfway between the first's.
    expect(drawn([along('a', 0), along('b', 12, 100)])).toEqual({ a: 4, b: 3 })
  })

  it('give way only to a chevron that stands on the earlier line, so every other line of a bundle keeps its own', () => {
    // b gives way to a; c stands, since b draws none beside it, and d gives way to c.
    const bundle = [along('a', 0), along('b', 13), along('c', 26), along('d', 39)]
    expect(drawn(bundle)).toEqual({ a: 4, b: 0, c: 4, d: 0 })
    // Given in another order, the lines' own order still says which stands.
    expect(drawn([...bundle].reverse())).toEqual({ d: 0, c: 4, b: 0, a: 4 })
    // z runs 6 from a, so a keeps none by the rule of 10 pixels, and b has nothing to give way to.
    expect(drawn([along('a', 0), along('z', -6), along('b', 12)])).toEqual({ a: 0, z: 0, b: 4 })
  })

  it('beside the card in hand give way to its lines, and beyond them stand as with none in hand', () => {
    const bundle = [along('a', 0), along('b', 13), along('c', 26), along('d', 39)]
    // a and c give way to b's; d stays without, as with no card in hand, though c now draws none.
    expect(drawn(bundle, 'b-to')).toEqual({ a: 0, b: 4, c: 0, d: 0 })
    // c's lines stand as they did; their neighbours had none to give.
    expect(drawn(bundle, 'c-from')).toEqual({ a: 4, b: 0, c: 4, d: 0 })
  })

  it("give way to an earlier line's chevrons where its route has bent before them, counted from its source", () => {
    // a comes down 200 and turns right along 0: its chevrons stand at 100, 300, 500 and 700 along
    // it, on the turn's run at x 100, 300, 500 and 700, beside b's 12 below; counted from the
    // turn instead, they would stand at x 200, 400 and 600, clear of b's.
    const a = { ...along('a', 0), points: [{ x: 0, y: -200 }, ...along('a', 0).points] }
    expect(drawn([a, along('b', 12)])).toEqual({ a: 5, b: 0 })
  })

  it('all stand on a line of the card in hand, and another line gives way to them whatever the order', () => {
    expect(drawn([along('a', 0), along('b', 12)], 'b-to')).toEqual({ a: 0, b: 4 })
    expect(drawn([along('a', 0), along('b', 12)], 'a-from')).toEqual({ a: 4, b: 0 })
    // Within 10 pixels of another line, the card in hand's line keeps them too.
    expect(drawn([along('a', 0), along('b', 6)], 'b-from')).toEqual({ a: 0, b: 4 })
  })

  it('give way by the 5 pixels and the 10 at the zoom itself, with arms at the step the marks keep', () => {
    // At a zoom of 0.5 and the same step, 24 units are 12 pixels: 2 between the arms' ends.
    const a = along('a', 0)
    const b = along('b', 24)
    const crowd = lineCrowdOf([a, b])
    const count = (line: typeof a) =>
      chevronsIn(
        lineChevronsOf(
          line.points,
          2,
          null,
          chevronStands(crowd, line, { chosen: null, scale: 2, zoom: 0.5 }),
        ),
      ).length
    expect([count(a), count(b)]).toEqual([2, 0])
  })
})
