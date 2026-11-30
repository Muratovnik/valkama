/**
 * Which line a press on the field finds, and which of its two ends the camera goes to.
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
