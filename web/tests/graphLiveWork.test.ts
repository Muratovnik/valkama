/**
 * Which live work on the graph is work going on now: only a turn running on the item, which
 * makes its lines live and its frame count it. Holding, waiting and silence are not. And the
 * scale a live mark keeps one size on the screen by: the ring 4px down to a quarter, the
 * overlaps that one size costs far out held to their bounds in the air the layout leaves
 * round a card, and the zoom past which a block's fill says work going on instead.
 */
import ELK from 'elkjs/lib/elk.bundled.js'
import { describe, expect, it } from 'vitest'

import type { PlacedFrame, PlacedNode } from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import { layout } from '@/widgets/work-item-graph/utils/graphLayout.ts'
import type { GraphLayout } from '@/widgets/work-item-graph/utils/graphLayout.ts'
import {
  liveMarksAt,
  liveMarkScaleAt,
  workFillsAt,
  workGoesOn,
} from '@/widgets/work-item-graph/utils/graphLiveWork.ts'

import { broadSpace, deepSpace } from './fixtures/graphSpaces.ts'

describe('work going on', () => {
  it('is only a turn running now, not an item held aside, a session waiting or fallen silent', () => {
    expect(workGoesOn({ state: 'working' })).toBe(true)
    expect(workGoesOn({ state: 'held' })).toBe(false)
    expect(workGoesOn({ state: 'waiting', long: false, asks: false })).toBe(false)
    expect(workGoesOn({ state: 'waiting', long: true, asks: true })).toBe(false)
    expect(workGoesOn({ state: 'quiet', quiet_since: '2026-11-02T08:00:00Z' })).toBe(false)
    expect(workGoesOn(undefined)).toBe(false)
  })
})

/** A zoom from `from` down to `to`, in many small steps, as a wheel takes the camera out. */
const zoomsBetween = (from: number, to: number, count = 400) =>
  Array.from({ length: count + 1 }, (_, index) => from * (to / from) ** (index / count))

describe("a live mark's size on the screen", () => {
  it("is the field's own at zoom 1, and twice and four times as many units at a half and a quarter", () => {
    expect(liveMarkScaleAt(1)).toBe(1)
    expect(liveMarkScaleAt(0.5)).toBe(2)
    expect(liveMarkScaleAt(0.25)).toBe(4)
  })

  it('stays within an eighth of a halving of one size on the screen at any zoom', () => {
    const zooms = zoomsBetween(1.45, 0.01)
    const onScreen = zooms.map((zoom) => zoom * liveMarkScaleAt(zoom))
    expect(onScreen).toHaveLength(401)
    expect(Math.min(...onScreen)).toBeGreaterThanOrEqual(2 ** (-1 / 8) - 1e-9)
    expect(Math.max(...onScreen)).toBeLessThanOrEqual(2 ** (1 / 8) + 1e-9)
  })

  it('changes four times in a halving of the zoom, not at every step of a wheel', () => {
    const scales = new Set(zoomsBetween(1, 0.5).map((zoom) => liveMarkScaleAt(zoom)))
    expect([...scales].toSorted((a, b) => a - b)).toEqual([1, 2 ** 0.25, 2 ** 0.5, 2 ** 0.75, 2])
  })

  it("keeps the ring 4px on the screen down to a quarter, and 16 of the field's units past it", () => {
    const near = zoomsBetween(1.45, 0.25)
    expect(near).toHaveLength(401)
    for (const zoom of near) {
      const { ringGap, ringWidth } = liveMarksAt(liveMarkScaleAt(zoom))
      // The gap and the stroke, 2px each, within the scale's eighth of a halving.
      expect((ringGap + ringWidth) * zoom, `at ${zoom}`).toBeGreaterThanOrEqual(
        4 * 2 ** (-1 / 8) - 1e-9,
      )
      expect((ringGap + ringWidth) * zoom, `at ${zoom}`).toBeLessThanOrEqual(
        4 * 2 ** (1 / 8) + 1e-9,
      )
    }
    expect(liveMarksAt(liveMarkScaleAt(0.25))).toMatchObject({ ringGap: 8, ringWidth: 8 })
    expect(liveMarksAt(liveMarkScaleAt(0.01))).toMatchObject({ ringGap: 8, ringWidth: 8 })
  })

  it("is the field's own size for a zoom the camera cannot have", () => {
    expect(liveMarkScaleAt(0)).toBe(1)
    expect(liveMarkScaleAt(-1)).toBe(1)
    expect(liveMarkScaleAt(Number.NaN)).toBe(1)
    expect(liveMarkScaleAt(Number.POSITIVE_INFINITY)).toBe(1)
  })
})

type Box = Pick<PlacedNode, 'height' | 'width' | 'x' | 'y'>

/** How far apart two boxes stand: the wider of their gaps across and down, below 0 where they overlap. */
const apart = (one: Box, other: Box) =>
  Math.max(
    other.x - (one.x + one.width),
    one.x - (other.x + other.width),
    other.y - (one.y + one.height),
    one.y - (other.y + other.height),
  )

const contains = (outer: Box, inner: Box) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width &&
  inner.y + inner.height <= outer.y + outer.height

/**
 * The least air the layout leaves round a card: to the next card, to a frame it does not
 * stand in, to its own frame's sides and bottom, and between its top and its frame's header.
 */
function leastAir({ frames, nodes }: GraphLayout) {
  const frameOf = new Map<string, PlacedFrame>(frames.map((frame) => [frame.id, frame]))
  const pairs = nodes.flatMap((one, index) => nodes.slice(index + 1).map((other) => [one, other]))
  const own = nodes.flatMap((node) => {
    const frame = frameOf.get(node.frameId)
    return frame ? [{ frame, node }] : []
  })
  return {
    cards: nodes.length,
    framed: own.length,
    card: Math.min(...pairs.map(([one, other]) => apart(one, other))),
    otherFrame: Math.min(
      ...nodes.flatMap((node) =>
        frames.filter((frame) => !contains(frame, node)).map((frame) => apart(node, frame)),
      ),
    ),
    edge: Math.min(
      ...own.map(({ frame, node }) =>
        Math.min(
          node.x - frame.x,
          frame.x + frame.width - (node.x + node.width),
          frame.y + frame.height - (node.y + node.height),
        ),
      ),
    ),
    underHead: Math.min(...own.map(({ frame, node }) => node.y - (frame.y + frame.header))),
  }
}

/**
 * The air a frame's header leaves under its last row: its own padding (`GraphFrameHead`, the
 * `--space-2` step), inside the room the layout gives the header.
 */
const HEAD_PADDING = 8

/** How far a card's live marks reach past each side of it, in the field's units, at `zoom`. */
function reachAt(zoom: number) {
  const marks = liveMarksAt(liveMarkScaleAt(zoom))
  const ring = marks.ringGap + marks.ringWidth
  // The ring goes round all four sides; the disc's lower half stands below the block, and its
  // end edge on the block's end.
  return { top: ring, start: ring, end: ring, bottom: Math.max(ring, marks.disc / 2) }
}

const sourceOf = ({ model }: ReturnType<typeof broadSpace>) => ({
  nodes: model.work_items,
  edges: model.links,
})

const engine = new ELK()
const laidOut = [
  ['the broad space in frames', () => layout(sourceOf(broadSpace()), engine)],
  ['the deep space in frames', () => layout(sourceOf(deepSpace()), engine)],
  [
    'the work under no goal, unframed',
    () => layout(sourceOf(broadSpace()), engine, false, { kind: 'none', scopeRootId: null }),
  ],
] as const

/**
 * How far the ring of one size may stand over what lies round its card, far out: the price
 * the owner took for it, the disc of the card over it on its ring and its ring on the last row
 * of a frame's header, its progress strip far out, each by at most 8 of the field's units.
 */
const OVERLAP_MOST = 8

describe.each(laidOut)("a card's live marks in %s", (_, place) => {
  const zooms = zoomsBetween(1.45, 0.01)

  it('never meet the marks of the card beside it, and meet those over it by 8 units at most', async () => {
    const air = leastAir(await place())
    expect(air.cards).toBeGreaterThan(1)
    // The layout's least gap between two cards, one over the other or side by side.
    expect(air.card).toBeCloseTo(36, 6)
    for (const zoom of zooms) {
      const reach = reachAt(zoom)
      expect(reach.end + reach.start, `side by side at ${zoom}`).toBeLessThan(air.card)
      expect(
        reach.bottom + reach.top - air.card,
        `one over the other at ${zoom}`,
      ).toBeLessThanOrEqual(OVERLAP_MOST)
    }
  })

  it("cross its header's last row by 8 units at most, and never its frame's sides or another frame", async () => {
    const air = leastAir(await place())
    const reaches = zooms.map((zoom) => reachAt(zoom))
    expect(reaches).toHaveLength(401)
    for (const reach of reaches) {
      expect(Math.max(...Object.values(reach))).toBeLessThan(air.otherFrame)
      // Where no card stands in a frame these hold of nothing, and Math.min() is Infinity. The
      // disc may stand over its own frame's bottom edge, on that frame's ground.
      expect(Math.max(reach.start, reach.end)).toBeLessThanOrEqual(air.edge)
      expect(reach.top - (air.underHead + HEAD_PADDING)).toBeLessThanOrEqual(OVERLAP_MOST)
    }
  })
})

describe("a block's fill", () => {
  it('says work going on only out past an eighth, where the reference is under 5px', () => {
    expect(workFillsAt(1)).toBe(false)
    expect(workFillsAt(0.25)).toBe(false)
    expect(workFillsAt(0.125)).toBe(false)
    expect(workFillsAt(0.12)).toBe(true)
    expect(workFillsAt(0.01)).toBe(true)
  })

  it('never says it for a zoom the camera cannot have', () => {
    expect(workFillsAt(0)).toBe(false)
    expect(workFillsAt(-1)).toBe(false)
    expect(workFillsAt(Number.NaN)).toBe(false)
    expect(workFillsAt(Number.POSITIVE_INFINITY)).toBe(false)
  })
})

describe('a framed layout', () => {
  it("sets a card 16 units off its frame's sides and bottom, and right under its header", async () => {
    const air = leastAir(await layout(sourceOf(broadSpace()), engine))
    expect(air.framed).toBeGreaterThan(1)
    expect(air.edge).toBeCloseTo(16, 6)
    expect(air.underHead).toBeCloseTo(0, 6)
  })
})

describe('the size a live mark keeps on the screen where the layout leaves it room', () => {
  it('rings a card 2px off and 2px wide, and draws an 18px disc, where the field is near', () => {
    expect(liveMarksAt(liveMarkScaleAt(1))).toEqual({ disc: 18, ringGap: 2, ringWidth: 2 })
  })

  it('keeps the disc 18px across down to about a third of the zoom, then 56 units', () => {
    const zooms = zoomsBetween(0.5, 0.34)
    expect(zooms).toHaveLength(401)
    for (const zoom of zooms) {
      const disc = liveMarksAt(liveMarkScaleAt(zoom)).disc * zoom
      expect(disc).toBeGreaterThanOrEqual(18 * 2 ** (-1 / 8) - 1e-9)
      expect(disc).toBeLessThanOrEqual(18 * 2 ** (1 / 8) + 1e-9)
    }
    expect(liveMarksAt(liveMarkScaleAt(0.1)).disc).toBe(56)
  })
})
