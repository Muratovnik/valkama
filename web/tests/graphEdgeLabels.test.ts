/**
 * Where the lines of the task in hand leave the field, and how their labels stand there
 * (DESIGN.md, the graph's lines): a label stands where its line leaves the sight for the last
 * time on its way to its far end, against the edge it crosses and whole inside the field; a
 * line whose far end shows, or that never crosses the sight, gets none; labels nearer to each
 * other than a finger's reach round each merge, round the corners too.
 *
 * The field is 1000 by 600 pixels, its labels 28 high and 4 in from its edges; the camera
 * stands at the field's origin at zoom 1 unless a case moves it.
 */
import { describe, expect, it } from 'vitest'

import {
  edgeLabels,
  inSight,
  leaving,
  placeLabel,
  taskEnds,
  withKept,
} from '@/widgets/work-item-graph/utils/graphEdgeLabels.ts'
import type { Leaving, LeavingEnd } from '@/widgets/work-item-graph/utils/graphEdgeLabels.ts'
import { NO_PARENT_FRAME } from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import type { PlacedFrame, PlacedNode } from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import type { GraphLayout, RoutedEdge } from '@/widgets/work-item-graph/utils/graphLayout.ts'

import { validateWorkItemRecord } from '@/shared/api/planningModel.ts'

import { workItem } from './browser/planningFixtures.ts'

const size = { width: 1000, height: 600 }
const still = { x: 0, y: 0, zoom: 1 }
const rule = { height: 28, inset: 4, gap: 16, merged: () => 60 }

/** A far end's box, 100 by 50, at a point of the field. */
const box = (x: number, y: number) => ({ x, y, width: 100, height: 50 })

/** A label with its key, 80 wide, standing where its line crosses an edge of the field. */
const label = (key: string, crossing: Leaving) => ({
  key,
  place: placeLabel(crossing, size, 80, rule),
})

/** A crossing at a point of an edge. */
const at = (side: Leaving['side'], x: number, y: number): Leaving => ({ side, x, y })

/** A far end whose line leaves at a point of an edge, its label 80 wide. */
const end = (member: string, side: Leaving['side'], x: number, y: number): LeavingEnd<string> => ({
  member,
  at: { side, x, y },
  width: 80,
})

/** What each label holds, for these ends. */
const members = (ends: LeavingEnd<string>[]) =>
  edgeLabels(ends, size, rule).map((label) => label.members)

/** A drawn line from `source` to `target` that stands for `links`. */
const line = (
  source: string,
  target: string,
  links: { from: string; to: string }[],
): RoutedEdge => ({
  id: `${source}>${target}`,
  kind: 'blocks',
  links: links.map((link) => ({ ...link, kind: 'blocks' })),
  points: [
    { x: 1, y: 1 },
    { x: 2, y: 2 },
  ],
  source,
  target,
})

/** A crossing to a thousandth of a pixel: the runs are cut at fractions of their length. */
const crossing = (found: Leaving | null) =>
  found && {
    side: found.side,
    x: Math.round(found.x * 1000) / 1000,
    y: Math.round(found.y * 1000) / 1000,
  }

describe('where a line leaves the sight', () => {
  it('leaves through the edge its run crosses, at the point it crosses, inset from the edge', () => {
    const route = [
      { x: 100, y: 300 },
      { x: 1500, y: 300 },
    ]
    expect(crossing(leaving(route, still, size, 4))).toEqual({ side: 'right', x: 996, y: 300 })
  })

  it('does not leave when its far end is in sight', () => {
    const route = [
      { x: 100, y: 300 },
      { x: 800, y: 300 },
    ]
    expect(crossing(leaving(route, still, size, 4))).toBeNull()
  })

  it('leaves towards its far end when both ends are out of sight and it crosses the sight', () => {
    const route = [
      { x: -500, y: 200 },
      { x: 1500, y: 200 },
    ]
    expect(crossing(leaving(route, still, size, 4))).toEqual({ side: 'right', x: 996, y: 200 })
  })

  it('does not leave a sight it never crosses', () => {
    const route = [
      { x: -500, y: -100 },
      { x: 1500, y: -100 },
      { x: 1500, y: 900 },
    ]
    expect(crossing(leaving(route, still, size, 4))).toBeNull()
  })

  it('leaves where it leaves for the last time, after leaving and coming back', () => {
    // Out through the right edge, back in from it, then out through the bottom.
    const route = [
      { x: 100, y: 100 },
      { x: 1200, y: 100 },
      { x: 1200, y: 400 },
      { x: 500, y: 400 },
      { x: 500, y: 800 },
    ]
    expect(crossing(leaving(route, still, size, 4))).toEqual({ side: 'bottom', x: 500, y: 596 })
  })

  it('leaves through one of the two edges a run crosses exactly at a corner', () => {
    const route = [
      { x: 900, y: 500 },
      { x: 1100, y: 700 },
    ]
    expect(crossing(leaving(route, still, size, 4))).toEqual({ side: 'right', x: 996, y: 596 })
  })

  it('reads the route through the camera', () => {
    // At half size and moved 100 right, 50 down, the field's 2000 stands at 1100, its 500 at 300.
    const camera = { x: 100, y: 50, zoom: 0.5 }
    const route = [
      { x: 0, y: 500 },
      { x: 2000, y: 500 },
    ]
    expect(crossing(leaving(route, camera, size, 4))).toEqual({ side: 'right', x: 996, y: 300 })
  })
})

describe('whether a far end shows', () => {
  it('shows when any of it is in sight', () => {
    expect(inSight(box(950, 300), still, size)).toBe(true)
    expect(inSight(box(-99, -49), still, size)).toBe(true)
  })

  it('does not show when all of it is out of sight, or only touches the edge', () => {
    expect(inSight(box(1000, 300), still, size)).toBe(false)
    expect(inSight(box(-100, 300), still, size)).toBe(false)
    expect(inSight(box(300, 600), still, size)).toBe(false)
  })

  it('is read through the camera', () => {
    // At zoom 2, the box at 600 stands at 1200 on the screen: out of a 1000-wide field.
    expect(inSight(box(600, 100), { x: 0, y: 0, zoom: 2 }, size)).toBe(false)
  })
})

describe('where a label stands', () => {
  it('stands against the edge it is on, its middle on the crossing', () => {
    expect(placeLabel(at('left', 4, 300), size, 80, rule)).toEqual({
      at: at('left', 4, 300),
      side: 'left',
      x: 4,
      y: 300,
      box: { x: 4, y: 286, width: 80, height: 28 },
    })
    expect(placeLabel(at('right', 996, 300), size, 80, rule).box).toEqual({
      x: 916,
      y: 286,
      width: 80,
      height: 28,
    })
    expect(placeLabel(at('top', 500, 4), size, 80, rule).box).toEqual({
      x: 460,
      y: 4,
      width: 80,
      height: 28,
    })
    expect(placeLabel(at('bottom', 500, 596), size, 80, rule).box).toEqual({
      x: 460,
      y: 568,
      width: 80,
      height: 28,
    })
  })

  it('moves along its edge only as far as keeps it whole inside the field', () => {
    expect(placeLabel(at('right', 996, 6), size, 80, rule).y).toBe(18)
    expect(placeLabel(at('left', 4, 599), size, 80, rule).y).toBe(582)
    expect(placeLabel(at('top', 990, 4), size, 80, rule).x).toBe(956)
    expect(placeLabel(at('bottom', 10, 596), size, 80, rule).x).toBe(44)
  })
})

describe('which labels stay', () => {
  const low = label('low', at('bottom', 500, 596))
  const side = label('side', at('right', 996, 300))

  it('keeps a label the camera took away while it is kept, where it stood, after the new ones', () => {
    const fresh = label('fresh', at('left', 4, 100))
    expect(withKept([fresh], [low, side], new Set(['low']), size)).toEqual([fresh, low])
  })

  it('draws a kept label the camera still has where the camera puts it, once', () => {
    const moved = label('low', at('bottom', 300, 596))
    expect(withKept([moved], [low], new Set(['low']), size)).toEqual([moved])
  })

  it('holds a kept label inside a field that shrank under it, along the same edge', () => {
    const shorter = { width: 1000, height: 300 }
    const narrower = { width: 600, height: 600 }
    const [stayLow] = withKept([], [low], new Set(['low']), shorter)
    expect([stayLow.place.side, stayLow.place.x, stayLow.place.y]).toEqual(['bottom', 500, 296])
    expect(stayLow.place.box.y + stayLow.place.box.height).toBeLessThanOrEqual(shorter.height)
    const [staySide] = withKept([], [side], new Set(['side']), narrower)
    expect([staySide.place.side, staySide.place.x, staySide.place.y]).toEqual(['right', 596, 300])
    expect(staySide.place.box.x + staySide.place.box.width).toBeLessThanOrEqual(narrower.width)
  })

  it('gives a kept label its place back when the field grows again under it', () => {
    // On the top edge near the right corner: a field 400 narrower moves it in along the edge.
    const corner = label('corner', at('top', 940, 4))
    const kept = new Set(['corner'])
    const [narrowed] = withKept([], [corner], kept, { width: 600, height: 600 })
    expect(narrowed.place.x).toBe(556)
    const [grown] = withKept([], [narrowed], kept, size)
    expect([grown.place.side, grown.place.x, grown.place.y]).toEqual(['top', 940, 4])
    expect(grown.place.box).toEqual(corner.place.box)
  })

  it('moves a kept label in only as far as clears the labels drawn now, and back once the field grows', () => {
    // Held in at 556 it would cover a label at 500 (box 460 to 540): it stands a gap before it.
    const fresh = label('fresh', at('top', 500, 4))
    const corner = label('corner', at('top', 940, 4))
    const kept = new Set(['corner'])
    const [drawnFresh, moved] = withKept([fresh], [corner], kept, { width: 600, height: 600 })
    expect(drawnFresh).toEqual(fresh)
    expect([moved.place.side, moved.place.x, moved.place.y]).toEqual(['top', 404, 4])
    expect(moved.place.box.x + moved.place.box.width).toBe(fresh.place.box.x - rule.gap)
    const [grown] = withKept([], [moved], kept, size)
    expect([grown.place.side, grown.place.x, grown.place.y]).toEqual(['top', 940, 4])
  })

  it('moves a kept label off one held against the same corner, a gap before it', () => {
    // Both 95.1 wide and held at 948.45: a gap before the other comes out a rounding short.
    const fresh = { key: 'fresh', place: placeLabel(at('top', 990, 4), size, 95.1, rule) }
    const corner = { key: 'corner', place: placeLabel(at('top', 980, 4), size, 95.1, rule) }
    expect(corner.place.box).toEqual(fresh.place.box)
    const [, moved] = withKept([fresh], [corner], new Set(['corner']), size)
    const room = fresh.place.box.x - (moved.place.box.x + moved.place.box.width)
    expect(room).toBeCloseTo(rule.gap, 6)
  })
})

describe('which labels merge', () => {
  it('runs clockwise round the field from its top left corner', () => {
    const ends = [
      end('left', 'left', 4, 300),
      end('bottom', 'bottom', 500, 596),
      end('right', 'right', 996, 300),
      end('top', 'top', 500, 4),
    ]
    expect(members(ends)).toEqual([['top'], ['right'], ['bottom'], ['left']])
  })

  it('merges two labels that stand nearer than the gap, and leaves two further apart', () => {
    // 28 high: at 300 and 330 they stand 2 apart, at 300 and 350, 22.
    expect(members([end('a', 'right', 996, 300), end('b', 'right', 996, 330)])).toEqual([
      ['a', 'b'],
    ])
    expect(members([end('a', 'right', 996, 300), end('b', 'right', 996, 350)])).toEqual([
      ['a'],
      ['b'],
    ])
  })

  it('stands a merged label where the middle one of what it holds stands, at its own width', () => {
    const [label] = edgeLabels(
      [end('a', 'right', 996, 300), end('b', 'right', 996, 320), end('c', 'right', 996, 340)],
      size,
      rule,
    )
    expect(label.members).toEqual(['a', 'b', 'c'])
    expect(label.place.y).toBe(320)
    expect(label.place.box.width).toBe(60)
  })

  it('merges labels on two edges that meet at a corner', () => {
    expect(members([end('top', 'top', 990, 4), end('right', 'right', 996, 10)])).toEqual([
      ['top', 'right'],
    ])
  })

  it('merges the last label round the field with the first, across the top left corner', () => {
    const ends = [
      end('top', 'top', 10, 4),
      end('middle', 'right', 996, 300),
      end('left', 'left', 4, 10),
    ]
    expect(members(ends)).toEqual([['middle'], ['left', 'top']])
  })

  it('merges again where a merged label comes near the next', () => {
    // a and b merge and stand at a; c stands 12 below that: they merge too, at b.
    expect(
      members([
        end('a', 'right', 996, 300),
        end('b', 'right', 996, 320),
        end('c', 'right', 996, 340),
      ]),
    ).toEqual([['a', 'b', 'c']])
  })
})

describe('which ends the task in hand has', () => {
  const base = { ...validateWorkItemRecord(workItem), comment_count: 0 }
  const card = (id: string, x: number): PlacedNode => ({
    ...base,
    work_item_id: id,
    x,
    y: 0,
    width: 264,
    height: 112,
    frameId: NO_PARENT_FRAME,
  })
  const folded: PlacedFrame = {
    id: 'goal',
    foldable: true,
    folded: true,
    goal: null,
    header: 120,
    x: 2000,
    y: 500,
    width: 312,
    height: 120,
    members: ['hidden-1', 'hidden-2'],
    parentId: null,
    progress: { active: 0, ahead: 0, blocked: 0, done: 0, review: 0, total: 0 },
  }
  const layout: GraphLayout = {
    nodes: [card('task', 0), card('far', 1000), card('other', 3000)],
    frames: [folded],
    edges: [
      line('task', 'far', [{ from: 'task', to: 'far' }]),
      line('goal', 'task', [
        { from: 'hidden-1', to: 'task' },
        { from: 'hidden-2', to: 'task' },
        { from: 'goal', to: 'task' },
      ]),
      line('far', 'other', [{ from: 'far', to: 'other' }]),
    ],
    width: 4000,
    height: 1000,
  }

  it('names each task linked by a drawn line once, and the drawn end the line runs to', () => {
    const ends = taskEnds(layout, 'task')
    expect(ends.map(({ id, end, folded }) => ({ id, end, folded }))).toEqual([
      { id: 'far', end: 'far', folded: false },
      { id: 'hidden-1', end: 'goal', folded: true },
      { id: 'hidden-2', end: 'goal', folded: true },
      { id: 'goal', end: 'goal', folded: false },
    ])
  })

  it('runs each route from the task in hand, and brings a frame into sight by its header', () => {
    const [far, hidden] = taskEnds(layout, 'task')
    expect(far.route).toEqual([
      { x: 1, y: 1 },
      { x: 2, y: 2 },
    ])
    expect(hidden.route).toEqual([
      { x: 2, y: 2 },
      { x: 1, y: 1 },
    ])
    expect(far.box).toEqual({ x: 1000, y: 0, width: 264, height: 112 })
    expect(hidden.box).toEqual({ x: 2000, y: 500, width: 312, height: 120 })
  })

  it('has none with no task in hand or no layout', () => {
    expect(taskEnds(layout, null)).toEqual([])
    expect(taskEnds(null, 'task')).toEqual([])
  })
})
