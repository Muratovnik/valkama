/**
 * Dots running along a live line, held to the rule `DESIGN.md` sets: a line's dots stand on a
 * lattice of cells 80 pixels long on the screen from its source, at any scale, each dot running
 * its cell toward the target at 40 pixels a second and ending where the next one starts; only
 * the cells a stretch of the line in sight crosses carry a dot, and one beside them; past 48 dots
 * together they run a whole number of cells apart; a line under 16 pixels on the screen carries
 * none; and when none may move, each stands in the middle of its cell.
 */
import { describe, expect, it } from 'vitest'

import {
  flowCellsOf,
  flowRunOf,
  flowStillOf,
  flowStrideOf,
  phaseOf,
} from '@/widgets/work-item-graph/utils/graphLiveFlow.ts'

/** Right 600, then down 200: 800 units long, its bend a quarter of the way from its end. */
const bent = [
  { x: 0, y: 0 },
  { x: 600, y: 0 },
  { x: 600, y: 0 },
  { x: 600, y: 200 },
]

/** Right 600, down 200 and back left 600: 1400 units, its two ends side by side. */
const hook = [
  { x: 0, y: 0 },
  { x: 600, y: 0 },
  { x: 600, y: 200 },
  { x: 0, y: 200 },
]

/** The point a `translate(x px, y px)` style puts a dot's centre on. */
function pointOf(transform: unknown) {
  const found = /^translate\((-?[\d.]+)px, (-?[\d.]+)px\)$/u.exec(String(transform))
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

/** Forty dots at a stride of one, fewer at a wider one. */
const forty = (stride: number) => 40 / stride

/** The frames of a pass that set how much the dot shows. */
const showings = (keyframes: Keyframe[]) =>
  keyframes.flatMap((frame) =>
    frame.opacity === undefined ? [] : [{ offset: frame.offset ?? 0, shown: frame.opacity }],
  )

describe('the cells of a line that carry a dot', () => {
  it('are one every 80 pixels on the screen from the source, at every scale', () => {
    // 800 units at a scale of 1 are ten cells of 80; at a scale of 4, 200 pixels: three, the last half one.
    expect(flowCellsOf(bent, 1, 1, null)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(flowCellsOf(bent, 4, 1, null)).toEqual([0, 1, 2])
  })

  it('are those a stretch in sight crosses and one beside them on each side', () => {
    // The stretch from 250 to 350 crosses cells 3 and 4.
    expect(flowCellsOf(bent, 1, 1, { x: 250, y: -50, width: 100, height: 100 })).toEqual([
      2, 3, 4, 5,
    ])
    // The hook's two ends stand in sight, and nothing between them.
    expect(flowCellsOf(hook, 1, 1, { x: -50, y: -50, width: 100, height: 300 })).toEqual([
      0, 1, 15, 16, 17,
    ])
  })

  it('are none on a line bent round the sight, its bounds across it, and on one under 16 pixels', () => {
    expect(flowCellsOf(bent, 1, 1, { x: 100, y: 100, width: 100, height: 50 })).toEqual([])
    // 800 units at a scale of 60 are about 13 pixels.
    expect(flowCellsOf(bent, 60, 1, null)).toEqual([])
  })

  it('stand a whole number of cells apart at a wider stride', () => {
    // At a stride of 2 a cell is 160 pixels: five on 800.
    expect(flowCellsOf(bent, 1, 2, null)).toEqual([0, 1, 2, 3, 4])
  })
})

describe('the stride the dots in sight run at', () => {
  it('is the fewest cells apart that keep them to 48', () => {
    expect(flowStrideOf((stride) => 100 / stride)).toBe(3)
    expect(flowStrideOf((stride) => 40 / stride)).toBe(1)
  })

  it('narrows again only where the narrower one fills three quarters of the budget or less', () => {
    // 40 dots fit 48 but not 36: from a stride of 3, the dots go to 2 and stay there.
    expect([flowStrideOf(forty, 3), flowStrideOf(forty, 2), flowStrideOf(forty, 1)]).toEqual([
      2, 2, 1,
    ])
  })

  it('widens no further where a wider one takes no dot away', () => {
    expect(flowStrideOf(() => 60)).toBe(1)
  })
})

describe('a dot running its cell', () => {
  it('crosses 40 pixels a second on the screen at every scale', () => {
    // A cell of 80 pixels in two seconds; at a stride of 2, 160 in four.
    expect([
      flowRunOf(bent, 1, 1, 3)?.duration,
      flowRunOf(bent, 4, 1, 0)?.duration,
      flowRunOf(bent, 1, 2, 0)?.duration,
    ]).toEqual([2000, 2000, 4000])
  })

  it('runs from its cell start to the next cell start, toward the target, through a bend', () => {
    expect(placings(flowRunOf(bent, 1, 1, 3)?.keyframes ?? [])).toEqual([
      { offset: 0, at: { x: 240, y: 0 } },
      { offset: 1, at: { x: 320, y: 0 } },
    ])
    expect(placings(flowRunOf(bent, 1, 1, 7)?.keyframes ?? [])).toEqual([
      { offset: 0, at: { x: 560, y: 0 } },
      { offset: 0.5, at: { x: 600, y: 0 } },
      { offset: 1, at: { x: 600, y: 40 } },
    ])
  })

  it('ends where the next cell dot starts, so the dots flow on as every pass starts over', () => {
    const cells = Array.from({ length: 9 }, (_, cell) => cell)
    const ends = cells.map(
      (cell) => placings(flowRunOf(bent, 1, 1, cell)?.keyframes ?? []).at(-1)?.at,
    )
    const starts = cells.map(
      (cell) => placings(flowRunOf(bent, 1, 1, cell + 1)?.keyframes ?? [])[0]?.at,
    )
    expect(ends).toHaveLength(9)
    expect(ends).toEqual(starts)
  })

  it('shows whole along a cell between others, fades in from the source and out at the target', () => {
    expect(showings(flowRunOf(bent, 1, 1, 3)?.keyframes ?? [])).toEqual([
      { offset: 0, shown: 1 },
      { offset: 1, shown: 1 },
    ])
    // 8 pixels of 80 to fade in.
    expect(showings(flowRunOf(bent, 1, 1, 0)?.keyframes ?? [])).toEqual([
      { offset: 0, shown: 0 },
      { offset: 0.1, shown: 1 },
      { offset: 1, shown: 1 },
    ])
  })

  it('in a last cell shorter than the rest, reaches the target and stays hidden for the rest of its pass', () => {
    // At a scale of 4 the last cell runs from 640 to 800 units, half of 320: 8 pixels to fade are 0.1 of it.
    const keyframes = flowRunOf(bent, 4, 1, 2)?.keyframes ?? []
    expect(placings(keyframes)).toEqual([
      { offset: 0, at: { x: 600, y: 40 } },
      { offset: 0.5, at: { x: 600, y: 200 } },
      { offset: 1, at: { x: 600, y: 200 } },
    ])
    expect(showings(keyframes)).toEqual([
      { offset: 0, shown: 1 },
      { offset: 0.4, shown: 1 },
      { offset: 0.5, shown: 0 },
      { offset: 1, shown: 0 },
    ])
  })

  it('moves by nothing but its transform and its opacity', () => {
    const properties = new Set(
      (flowRunOf(bent, 1, 1, 7)?.keyframes ?? []).flatMap((frame) =>
        Object.keys(frame).filter((key) => key !== 'offset'),
      ),
    )
    expect([...properties].sort()).toEqual(['opacity', 'transform'])
  })

  it('is none past the line end, before its start or on a line too short', () => {
    expect([
      flowRunOf(bent, 1, 1, 10),
      flowRunOf(bent, 1, 1, -1),
      flowRunOf(bent, 60, 1, 0),
    ]).toEqual([null, null, null])
  })
})

describe('the start of a line dots', () => {
  it('is the same for a line at every drawing and differs between lines', () => {
    expect(phaseOf('edge-a')).toBe(phaseOf('edge-a'))
    expect(phaseOf('edge-a')).not.toBe(phaseOf('edge-b'))
    expect(phaseOf('edge-a')).toBeGreaterThanOrEqual(0)
    expect(phaseOf('edge-a')).toBeLessThan(1)
  })
})

describe('dots that may not move', () => {
  it('stand in the middle of their cells', () => {
    expect(flowStillOf(bent, 1, 1, [2, 3]).map((style) => pointOf(style))).toEqual([
      { x: 200, y: 0 },
      { x: 280, y: 0 },
    ])
    // The last cell at a scale of 4 runs from 640 to 800: its middle is 720, 120 down the bend.
    expect(flowStillOf(bent, 4, 1, [2]).map((style) => pointOf(style))).toEqual([
      { x: 600, y: 120 },
    ])
  })

  it('are none past the line end or on a line too short', () => {
    expect([flowStillOf(bent, 1, 1, [10]), flowStillOf(bent, 60, 1, [0])]).toEqual([[], []])
  })
})
