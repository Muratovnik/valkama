/**
 * Which line a press on the field finds, and which of its two ends the camera goes to; and
 * whether another line runs near a point of one (`lineCrowdOf`).
 *
 * A line takes no pointer of its own (`GraphField`), so a press is matched to a line by its
 * route: the line it finds is the one whose route passes nearest the press, within `reach`
 * of it, so a press beside a thin stroke still finds it. The camera then goes to the end
 * farther from where it looks, as yFiles' Smart Click Navigation does: from the end in sight
 * to the one the line leads away to. An end is what names it there: a card, or a frame's
 * header.
 */

import type { GraphLayout, RoutedEdge } from '@/widgets/work-item-graph/utils/graphLayout.ts'
import { headerBox, nodeCentre } from '@/widgets/work-item-graph/utils/graphWalk.ts'
import type { Box } from '@/widgets/work-item-graph/utils/graphWalk.ts'

/** A point in the field's own units. */
export interface FieldPoint {
  x: number
  y: number
}

/** How far `point` lies from the straight run from `start` to `end`. */
function runDistance(point: FieldPoint, start: FieldPoint, end: FieldPoint): number {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const squared = dx * dx + dy * dy
  const along =
    squared === 0
      ? 0
      : Math.min(1, Math.max(0, ((point.x - start.x) * dx + (point.y - start.y) * dy) / squared))
  return Math.hypot(point.x - (start.x + along * dx), point.y - (start.y + along * dy))
}

/** How far `point` lies from a route: from the nearest of its straight runs. */
function routeDistance(points: readonly FieldPoint[], point: FieldPoint): number {
  let nearest = Number.POSITIVE_INFINITY
  for (let index = 1; index < points.length; index += 1)
    nearest = Math.min(nearest, runDistance(point, points[index - 1], points[index]))
  return nearest
}

/** The line a press at `point` finds: the one whose route passes nearest it, no further than `reach`. */
export function lineAt(
  edges: readonly RoutedEdge[],
  point: FieldPoint,
  reach: number,
): RoutedEdge | null {
  let found: RoutedEdge | null = null
  let nearest = Number.POSITIVE_INFINITY
  for (const edge of edges) {
    const distance = routeDistance(edge.points, point)
    if (distance <= reach && distance < nearest) {
      found = edge
      nearest = distance
    }
  }
  return found
}

/** How wide a square of the field the crowd files a line's runs under, in the field's units. */
const CROWD_CELL = 64

/** The drawn lines near a point, asked of a line's own point. */
export interface LineCrowd {
  /** Whether no line but the one `id` names runs within `reach` of `point`. */
  clearOf(id: string, point: FieldPoint, reach: number): boolean
}

/** The square of `CROWD_CELL` a coordinate of the field falls in. */
const squareOf = (value: number) => Math.floor(value / CROWD_CELL)

/** The keys of the squares the box from `low` to `high` crosses. */
function squaresCrossed(low: FieldPoint, high: FieldPoint): string[] {
  const keys: string[] = []
  for (let x = squareOf(low.x); x <= squareOf(high.x); x += 1)
    for (let y = squareOf(low.y); y <= squareOf(high.y); y += 1) keys.push(`${x},${y}`)
  return keys
}

/**
 * The lines `edges` as a crowd to ask whether another line runs near a point: each straight run
 * of each route filed under every square of `CROWD_CELL` its bounds cross, so a point asks only
 * the runs of the squares its reach crosses, not every run of the field.
 */
export function lineCrowdOf(edges: readonly Pick<RoutedEdge, 'id' | 'points'>[]): LineCrowd {
  const squares = new Map<string, { end: FieldPoint; id: string; start: FieldPoint }[]>()
  for (const { id, points } of edges)
    for (let index = 1; index < points.length; index += 1) {
      const start = points[index - 1]
      const end = points[index]
      const low = { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y) }
      const high = { x: Math.max(start.x, end.x), y: Math.max(start.y, end.y) }
      for (const key of squaresCrossed(low, high)) {
        const filed = squares.get(key)
        if (filed) filed.push({ end, id, start })
        else squares.set(key, [{ end, id, start }])
      }
    }
  return {
    clearOf(id, point, reach) {
      const near = squaresCrossed(
        { x: point.x - reach, y: point.y - reach },
        { x: point.x + reach, y: point.y + reach },
      )
      return near.every((key) =>
        (squares.get(key) ?? []).every(
          (run) => run.id === id || runDistance(point, run.start, run.end) > reach,
        ),
      )
    },
  }
}

/** What the camera brings into sight for a drawn end: the card, or the frame's header. */
export function endBox(layout: GraphLayout, id: string): Box | null {
  const card = layout.nodes.find((node) => node.work_item_id === id)
  if (card) return { x: card.x, y: card.y, width: card.width, height: card.height }
  const frame = layout.frames.find((each) => each.id === id)
  return frame ? headerBox(frame) : null
}

/**
 * Of a line's two ends, the one farther from `centre`, where the camera looks: measured from
 * the centre of each end's box. Two ends as far go to the arrow's.
 */
export function farEnd(layout: GraphLayout, edge: RoutedEdge, centre: FieldPoint): Box | null {
  const source = endBox(layout, edge.source)
  const target = endBox(layout, edge.target)
  if (!source || !target) return target ?? source
  const away = (box: Box) => {
    const middle = nodeCentre(box)
    return Math.hypot(middle.x - centre.x, middle.y - centre.y)
  }
  return away(source) > away(target) ? source : target
}
