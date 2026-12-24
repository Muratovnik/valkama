/**
 * What a card's marker says outside a chain (`nodeMarkerState`), and what a block's fill says
 * out past the zoom where the reference, the ring and the sign stop telling work going on from
 * a hold (`farFillOf`). The block draws the fill and the key names it, so both ask here.
 */
import type { LiveWork } from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import { workGoesOn } from '@/widgets/work-item-graph/utils/graphLiveWork.ts'

import { waitOf } from '@/entities/work-item/utils/taskWork.ts'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import type { SemanticStatePair } from '@/shared/lib/uiSystem.ts'

export type NodeMarkerState = Extract<
  SemanticStatePair,
  { dimension: 'work-item-node-marker' }
>['state']

/**
 * The marker answers the next operational question in priority order: an item ready to start
 * outranks ownership, a hold with nobody at work says that it waits, ownership outranks its resting workflow category, and the shared UI
 * system owns the resulting tone.
 */
export function nodeMarkerState(
  node: Pick<WorkItemBrief, 'claim_ref' | 'open' | 'state' | 'work'>,
  ready: boolean,
): NodeMarkerState {
  if (ready) return 'workable'
  if (waitOf(node)) return 'waiting'
  if (node.claim_ref && node.open) return 'claimed'
  // A chain draws its goals and stages as nodes; an accepted open one stands in no category.
  return node.state?.category ?? 'containers'
}

/**
 * What a block's fill says far out, outside a chain: work going on, whatever the marker; a
 * hold with no work going on; or nothing, where the marker's colour stands.
 */
export function farFillOf(
  marker: NodeMarkerState,
  live: LiveWork | null | undefined,
): 'working' | 'held' | null {
  if (workGoesOn(live ?? undefined)) return 'working'
  return marker === 'claimed' ? 'held' : null
}
