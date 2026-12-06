/**
 * Which line a press finds (DESIGN.md, the graph's lines): the one whose route passes
 * nearest the press, within the reach the press is given, along any of its straight runs;
 * and which end the camera goes to: the one farther from where it looks, the arrow's when
 * both are as far, a frame's end by its header; and whether a line other than one runs within a
 * reach of a point, wherever on the field the two stand.
 */
import { describe, expect, it } from 'vitest'

import { NO_PARENT_FRAME } from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import type { PlacedFrame, PlacedNode } from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import type { GraphLayout, RoutedEdge } from '@/widgets/work-item-graph/utils/graphLayout.ts'
import { farEnd, lineAt, lineCrowdOf } from '@/widgets/work-item-graph/utils/graphLineReach.ts'

import { validateWorkItemRecord } from '@/shared/api/planningModel.ts'

import { workItem } from './browser/planningFixtures.ts'

const base = { ...validateWorkItemRecord(workItem), comment_count: 0 }

function card(id: string, x: number, y: number): PlacedNode {
  return { ...base, work_item_id: id, x, y, width: 264, height: 112, frameId: NO_PARENT_FRAME }
}

const frame: PlacedFrame = {
  id: 'goal',
  foldable: true,
  folded: false,
  goal: null,
  header: 160,
  x: 2000,
  y: 0,
  width: 600,
  height: 800,
  members: [],
  parentId: null,
  progress: { active: 0, ahead: 0, blocked: 0, done: 0, review: 0, total: 0 },
}

function line(source: string, target: string, points: { x: number; y: number }[]): RoutedEdge {
  return { id: `${source}>${target}`, kind: 'blocks', links: [], points, source, target }
}

// A at the top left, B down to the right, joined by a route with two bends.
const a = card('A', 0, 0)
const b = card('B', 1000, 400)
const ab = line('A', 'B', [
  { x: 264, y: 56 },
  { x: 600, y: 56 },
  { x: 600, y: 456 },
  { x: 1000, y: 456 },
])
const bGoal = line('B', 'goal', [
  { x: 1264, y: 456 },
  { x: 2000, y: 400 },
])
const layout: GraphLayout = {
  nodes: [a, b],
  frames: [frame],
  edges: [ab, bGoal],
  width: 2600,
  height: 800,
}

describe('the line a press finds', () => {
  it('finds a line on its stroke, along any of its runs', () => {
    expect(lineAt(layout.edges, { x: 400, y: 56 }, 14)).toBe(ab)
    expect(lineAt(layout.edges, { x: 600, y: 300 }, 14)).toBe(ab)
    expect(lineAt(layout.edges, { x: 800, y: 456 }, 14)).toBe(ab)
  })

  it('finds a line beside its stroke within the reach, and not past it', () => {
    expect(lineAt(layout.edges, { x: 400, y: 66 }, 14)).toBe(ab)
    expect(lineAt(layout.edges, { x: 612, y: 300 }, 14)).toBe(ab)
    expect(lineAt(layout.edges, { x: 400, y: 71 }, 14)).toBeNull()
    // Past a route's end the reach is round its last point, not along the run carried on.
    expect(lineAt(layout.edges, { x: 240, y: 56 }, 14)).toBeNull()
  })

  it('finds the nearer of two lines within the reach', () => {
    const below = line('A', 'B', [
      { x: 264, y: 66 },
      { x: 590, y: 66 },
    ])
    expect(lineAt([ab, below], { x: 400, y: 63 }, 14)).toBe(below)
    expect(lineAt([ab, below], { x: 400, y: 59 }, 14)).toBe(ab)
  })

  it('finds nothing on a field with no line', () => {
    expect(lineAt([], { x: 400, y: 56 }, 14)).toBeNull()
  })
})

describe('another line near a point', () => {
  /** Right along the top, 1000 units: the line a chevron of which asks. */
  const own = line('P', 'Q', [
    { x: 0, y: 0 },
    { x: 1000, y: 0 },
  ])

  it('is none where only the line asking runs', () => {
    expect(lineCrowdOf([own]).clearOf(own.id, { x: 300, y: 0 }, 7)).toBe(true)
  })

  it('is a line running within the reach, and none past it', () => {
    const beside = line('R', 'S', [
      { x: 0, y: 6 },
      { x: 1000, y: 6 },
    ])
    const crowd = lineCrowdOf([own, beside])
    expect([
      crowd.clearOf(own.id, { x: 300, y: 0 }, 7),
      crowd.clearOf(own.id, { x: 300, y: 0 }, 5),
    ]).toEqual([false, true])
  })

  it('is found across the squares the field is filed by, and along a run whose ends are far', () => {
    // 644 stands in the square after 639's; the long run's ends stand thousands of units off.
    const across = line('R', 'S', [
      { x: 644, y: -50 },
      { x: 644, y: 50 },
    ])
    const long = line('T', 'U', [
      { x: -5000, y: -6 },
      { x: 5000, y: -6 },
    ])
    expect([
      lineCrowdOf([own, across]).clearOf(own.id, { x: 639, y: 0 }, 7),
      lineCrowdOf([own, long]).clearOf(own.id, { x: 300, y: 0 }, 7),
    ]).toEqual([false, false])
  })

  it("names each run passing within the reach once, the asking line's too, with how far along its route it starts", () => {
    // Down 94, then right along y 100 across the squares' edge at 128: the second run is filed twice.
    const bent = line('R', 'S', [
      { x: 0, y: 6 },
      { x: 0, y: 100 },
      { x: 1000, y: 100 },
    ])
    const crowd = lineCrowdOf([own, bent])
    const near = (point: { x: number; y: number }, reach: number) =>
      crowd
        .runsNear(point, reach)
        .map(({ id, from, routeLength }) => [id, from, routeLength])
        .sort((one, other) => String(one).localeCompare(String(other)))
    expect(near({ x: 300, y: 0 }, 7)).toEqual([[own.id, 0, 1000]])
    expect(near({ x: 4, y: 4 }, 7)).toEqual([
      [own.id, 0, 1000],
      [bent.id, 0, 1094],
    ])
    expect(near({ x: 130, y: 96 }, 7)).toEqual([[bent.id, 94, 1094]])
  })
})

const boxOf = (node: PlacedNode) => ({
  x: node.x,
  y: node.y,
  width: node.width,
  height: node.height,
})

describe('the end the camera goes to', () => {
  it('goes to the end farther from where the camera looks, either way along the line', () => {
    expect(farEnd(layout, ab, { x: 100, y: 60 })).toEqual(boxOf(b))
    expect(farEnd(layout, ab, { x: 1100, y: 460 })).toEqual(boxOf(a))
  })

  it("goes to the arrow's end when both ends are as far", () => {
    // Halfway between the centres of A (132, 56) and B (1132, 456).
    expect(farEnd(layout, ab, { x: 632, y: 256 })).toEqual(boxOf(b))
  })

  it("goes to a frame's header, not its whole box", () => {
    expect(farEnd(layout, bGoal, { x: 1100, y: 460 })).toEqual({
      x: 2000,
      y: 0,
      width: 600,
      height: 160,
    })
  })
})
