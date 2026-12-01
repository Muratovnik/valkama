/**
 * Dots running along a live line, held to the rule `DESIGN.md` sets: a dot crosses 40 pixels a
 * second on the screen and follows the one before it 80 pixels or more behind, close up and far
 * out alike; a line under 16 pixels on the screen carries none, a short one a single dot that
 * waits out a spacing, a long one 12 at most, and the lines in sight 48 together at most; every
 * dot runs from the line's source to its target; when none may move, each stands in the middle
 * of its share of the line; and only a line in sight carries any.
 */
import { describe, expect, it } from 'vitest'

import {
  flowCountsOf,
  flowRunOf,
  flowStillOf,
  inSight,
  phaseOf,
  sightOf,
} from '@/widgets/work-item-graph/utils/graphLiveFlow.ts'

/** Right 600, then down 200: 800 units long, its bend a quarter of the way from its end. */
const bent = [
  { x: 0, y: 0 },
  { x: 600, y: 0 },
  { x: 600, y: 0 },
  { x: 600, y: 200 },
]

/** The point a `translate(x px, y px)` style puts a dot's centre on. */
function pointOf(transform: unknown) {
  const found = /^translate\((-?[\d.]+)px, (-?[\d.]+)px\)$/.exec(String(transform))
  return found ? { x: Number(found[1]), y: Number(found[2]) } : null
}

/** The frames of a pass that place the dot, with where each puts it. */
function placings(keyframes: Keyframe[]) {
  return keyframes.flatMap((frame) =>
    frame.transform === undefined
      ? []
      : [{ offset: frame.offset ?? 0, at: pointOf(frame.transform) }],
  )
}

describe('a dot running along a line', () => {
  it('crosses 40 pixels a second on the screen at every scale', () => {
    // 800 units are 800 pixels at a scale of 1, a 20 second pass, and 200 at a scale of 4, 5.
    expect(flowRunOf(bent, 1, 0)?.duration).toBeCloseTo(20_000)
    expect(flowRunOf(bent, 4, 0)?.duration).toBeCloseTo(5000)
  })

  it('follows the dot before it 80 pixels or more behind on the screen', () => {
    // Ten dots on 800 pixels, two seconds apart; two on 200, two and a half.
    const gaps = [1, 4].map((scale) => {
      const run = flowRunOf(bent, scale, 0)
      return {
        dots: run?.delays.length,
        gap: Math.abs((run?.delays[1] ?? 0) - (run?.delays[0] ?? 0)),
      }
    })
    expect(gaps).toEqual([
      { dots: 10, gap: expect.closeTo(2000, 6) },
      { dots: 2, gap: expect.closeTo(2500, 6) },
    ])
  })

  it('runs from the line source to its target through its bend', () => {
    const frames = placings(flowRunOf(bent, 1, 0)?.keyframes ?? [])
    expect(frames).toEqual([
      { offset: 0, at: { x: 0, y: 0 } },
      { offset: 0.75, at: { x: 600, y: 0 } },
      { offset: 1, at: { x: 600, y: 200 } },
    ])
  })

  it('comes in and leaves by its opacity, shown between', () => {
    const shown = (flowRunOf(bent, 1, 0)?.keyframes ?? []).flatMap((frame) =>
      frame.opacity === undefined ? [] : [frame.opacity],
    )
    expect(shown).toEqual([0, 1, 1, 0])
  })

  it('moves by nothing but its transform and its opacity', () => {
    const properties = new Set(
      (flowRunOf(bent, 1, 0)?.keyframes ?? []).flatMap((frame) =>
        Object.keys(frame).filter((key) => key !== 'offset'),
      ),
    )
    expect([...properties].sort()).toEqual(['opacity', 'transform'])
  })

  it('runs as many as it is given, where that is fewer than its length takes', () => {
    expect(flowRunOf(bent, 1, 0, 3)?.delays).toHaveLength(3)
    expect(flowRunOf(bent, 1, 0, 30)?.delays).toHaveLength(10)
  })
})

describe('how many dots lines carry', () => {
  it('is one every 80 pixels, 12 at most on a line however long', () => {
    expect(flowCountsOf([bent], 1)).toEqual([10])
    // 800 units at a hundredth are 80 000 pixels.
    expect(flowCountsOf([bent], 1 / 100)).toEqual([12])
  })

  it('is none under 16 pixels on the screen, and one on a line shorter than a spacing', () => {
    // 800 units at a scale of 60 are about 13 pixels; at 40, 20.
    expect(flowRunOf(bent, 60, 0)).toBeNull()
    expect(flowCountsOf([bent, bent], 60)).toEqual([0, 0])
    expect(flowCountsOf([bent], 40)).toEqual([1])
  })

  it('is 48 at most together, each line its share by its length and one at least', () => {
    // Six lines of 800 pixels would carry ten each, sixty together; one of 20 pixels, one.
    const short = [
      { x: 0, y: 0 },
      { x: 20, y: 0 },
    ]
    const counts = flowCountsOf([...Array.from({ length: 6 }, () => bent), short], 1)
    expect(counts).toEqual([7, 7, 7, 7, 7, 7, 1])
    expect(counts.reduce((sum, count) => sum + count)).toBeLessThanOrEqual(48)
  })
})

describe('a short line', () => {
  it('carries one dot that runs it at the speed of any and waits out a spacing hidden', () => {
    // 800 units at a scale of 20 are 40 pixels: half a spacing, run in one second of two.
    const run = flowRunOf(bent, 20, 0)
    expect(run?.delays).toHaveLength(1)
    expect(run?.duration).toBeCloseTo(2000)
    const frames = run?.keyframes ?? []
    const arrived = frames.find((frame) => frame.offset === 0.5)
    expect(pointOf(arrived?.transform)).toEqual({ x: 600, y: 200 })
    expect(arrived?.opacity).toBe(0)
    expect(frames.at(-1)).toMatchObject({ offset: 1, opacity: 0 })
  })
})

describe('the start of a line dots', () => {
  it('is the same for a line at every drawing and differs between lines', () => {
    expect(phaseOf('edge-a')).toBe(phaseOf('edge-a'))
    expect(phaseOf('edge-a')).not.toBe(phaseOf('edge-b'))
    expect(phaseOf('edge-a')).toBeGreaterThanOrEqual(0)
    expect(phaseOf('edge-a')).toBeLessThan(1)
  })

  it('puts each dot the given share of a pass in, its followers evenly behind it', () => {
    const run = flowRunOf(bent, 1, 0.25)
    const duration = run?.duration ?? 0
    // Ten dots on 800 pixels, the first a quarter of a pass in.
    expect(run?.delays.map((delay) => -delay / duration)).toEqual(
      Array.from({ length: 10 }, (_, dot) => expect.closeTo((dot / 10 + 0.25) % 1, 9)),
    )
  })
})

describe('dots that may not move', () => {
  it('stand in the middle of their shares of the line, as many as would run', () => {
    // 800 pixels carry ten dots, at 40, 120, … 760 along the route.
    const places = flowStillOf(bent, 1).map((place) => pointOf(place))
    expect(places).toHaveLength(10)
    expect(places[0]).toEqual({ x: 40, y: 0 })
    expect(places[7]).toEqual({ x: 600, y: 0 })
    expect(places[9]).toEqual({ x: 600, y: 160 })
  })

  it('are as many as given, where that is fewer', () => {
    expect(flowStillOf(bent, 1, 2).map((place) => pointOf(place))).toEqual([
      { x: 200, y: 0 },
      { x: 600, y: 0 },
    ])
  })

  it('are none on a line too short on the screen', () => {
    expect(flowStillOf(bent, 60)).toEqual([])
  })
})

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
})
