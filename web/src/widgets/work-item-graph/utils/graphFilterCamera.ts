import type { Dimensions, ViewportTransform } from '@vue-flow/core'

import { graphWholeView } from '@/widgets/work-item-graph/utils/graphCamera.ts'
import type { GraphFieldSize } from '@/widgets/work-item-graph/utils/graphCamera.ts'
import type { GraphLayout } from '@/widgets/work-item-graph/utils/graphLayout.ts'
import { sightOf } from '@/widgets/work-item-graph/utils/graphSight.ts'
import { nodeCentre, sightBox, walkTargets } from '@/widgets/work-item-graph/utils/graphWalk.ts'
import type { Box } from '@/widgets/work-item-graph/utils/graphWalk.ts'

/** The last drawing and where the operator was looking before switching Open or All. */
export interface GraphFilterSight {
  camera: ViewportTransform
  dimensions: Dimensions
  graph: GraphLayout
  origin: { x: number; y: number }
  overview: boolean
  target: string | null
}

function overlaps(box: Box, sight: Box): boolean {
  return (
    box.x < sight.x + sight.width &&
    sight.x < box.x + box.width &&
    box.y < sight.y + sight.height &&
    sight.y < box.y + box.height
  )
}

/** Keep the same visible target at its screen position as a new set of work is laid out. */
export function graphFilterCamera(
  before: GraphFilterSight,
  graph: GraphLayout,
  field: GraphFieldSize,
  origin: { x: number; y: number },
): ViewportTransform | null {
  const sight = sightOf(before.camera, before.dimensions)
  if (!sight) return null

  const options = { overview: before.overview }
  const next = new Map(walkTargets(graph, options).map((target) => [target.id, target]))
  const visible = walkTargets(before.graph, options).filter(
    (target) => next.has(target.id) && overlaps(sightBox(target), sight),
  )
  const centre = nodeCentre(sight)
  const distance = (target: Box) => {
    const point = nodeCentre(target)
    return Math.hypot(point.x - centre.x, point.y - centre.y)
  }
  const held =
    visible.find((target) => target.id === before.target) ??
    visible.sort((a, b) => distance(a) - distance(b))[0]
  const matched = held && next.get(held.id)
  if (!held || !matched) return null

  const old = sightBox(held)
  const target = sightBox(matched)
  const { camera } = before
  const zoom = Math.max(camera.zoom, graphWholeView(graph, field)?.zoom ?? camera.zoom)
  return {
    x: camera.x + old.x * camera.zoom - target.x * zoom + before.origin.x - origin.x,
    y: camera.y + old.y * camera.zoom - target.y * zoom + before.origin.y - origin.y,
    zoom,
  }
}
