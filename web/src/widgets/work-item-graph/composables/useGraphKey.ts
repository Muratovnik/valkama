/**
 * What the key to the field names beside the chain's groups: the lines, the live line of work
 * going on, the sessions' signs and the muted fill of a hold far out. Only what the field draws.
 */

import { computed } from 'vue'
import type { Ref } from 'vue'

import type { LiveWork, PlacedFrame } from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import type { GraphLayout } from '@/widgets/work-item-graph/utils/graphLayout.ts'
import { signsOf, workGoesOn } from '@/widgets/work-item-graph/utils/graphLiveWork.ts'
import { farFillOf, nodeMarkerState } from '@/widgets/work-item-graph/utils/graphNodeMarker.ts'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'

interface KeyInput {
  drawn: Ref<GraphLayout | null>
  live: Ref<Readonly<Record<string, LiveWork>>>
  /** The camera can go out past the zoom where a block's fill says work going on. */
  farReachable: () => boolean
  /** The field is narrowed to a chain, whose colours are places in it rather than holds. */
  inChain: () => boolean
  /** An item of the field by its id. */
  item: (id: string) => WorkItemBrief | undefined
  /** The items the space says are ready. */
  ready: () => ReadonlySet<string>
}

export function useGraphKey(input: KeyInput) {
  /**
   * The items whose live work moves on: an agent is seen working on them now. A line is live
   * when one of its links reaches one, and a frame counts those under it. It stays the whole
   * space's set: a drawn line folded onto a frame reaches items no card shows.
   */
  const moving = computed(
    () => new Set(Object.keys(input.live.value).filter((id) => workGoesOn(input.live.value[id]))),
  )
  const cards = computed(() => input.drawn.value?.nodes.map((node) => node.work_item_id) ?? [])
  const workingIn = (frame: PlacedFrame) =>
    frame.members.filter((id) => moving.value.has(id)).length
  /**
   * Something on the field is worked on now: a drawn card being worked on, or a drawn frame, folded or
   * open, that counts work moving under it. Only then does the key name the live line; a
   * fold keeps a frame's count, so it never adds or drops that word.
   */
  const anyMoving = computed(
    () =>
      cards.value.some((id) => moving.value.has(id)) ||
      (input.drawn.value?.frames ?? []).some((frame) => workingIn(frame) > 0),
  )
  /** The sessions' signs the drawn cards show, as a card or as a block zoomed out past reading. */
  const signs = computed(() => signsOf(cards.value.map((id) => input.live.value[id])))
  /**
   * Whether a drawn card is a hold with no work going on outside a chain: zoomed out
   * past telling the two apart, its block goes muted (`farFillOf`), and the key names that.
   * Where the camera cannot go out that far, as on a phone, no block ever goes muted. The zoom stays the key's own to read, so the view
   * re-renders at no zoom.
   */
  const holds = computed(
    () =>
      input.farReachable() &&
      !input.inChain() &&
      cards.value.some((id) => {
        const item = input.item(id)
        if (!item) return false
        const marker = nodeMarkerState(item, input.ready().has(id))
        return farFillOf(marker, input.live.value[id]) === 'held'
      }),
  )
  const hasEdges = computed(() => Boolean(input.drawn.value?.edges.length))
  return {
    anyMoving,
    hasEdges,
    holds,
    moving,
    signs,
    workingIn,
  }
}
