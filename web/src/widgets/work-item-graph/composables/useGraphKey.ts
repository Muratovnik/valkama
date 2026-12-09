/**
 * What the key above the field names beside the chain's groups — the lines, the live
 * line of work going on, the sessions' signs and the muted fill of a hold far out — and the
 * places it keeps for what a fold hides.
 *
 * The key names only what the field draws. A fold hides cards, and with them the signs
 * and the lines they drew; were the key to drop those words, the strip above the field
 * would lose a row and the field would move under the hand that pressed the fold. So the
 * key keeps, unseen, the place of what the field would draw were every frame open
 * (`drawable`), as it keeps the place of «Done» while the closed switch is off.
 */

import { computed } from 'vue'
import type { Ref } from 'vue'

import type { FrameProjection } from '@/widgets/work-item-graph/utils/graphFrames.ts'
import type { LiveWork, PlacedFrame } from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import type { GraphLayout } from '@/widgets/work-item-graph/utils/graphLayout.ts'
import { signsOf, workGoesOn } from '@/widgets/work-item-graph/utils/graphLiveWork.ts'
import { farFillOf, nodeMarkerState } from '@/widgets/work-item-graph/utils/graphNodeMarker.ts'

import type { PlanningEdge, WorkItemBrief } from '@/shared/api/planningModel.ts'

interface KeyInput {
  drawn: Ref<GraphLayout | null>
  live: Ref<Readonly<Record<string, LiveWork>>>
  projected: Ref<FrameProjection | null>
  edges: () => readonly PlanningEdge[]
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
  /** What the field would draw were every frame open; a flat field folds nothing. */
  const drawable = computed(
    () => input.projected.value?.drawable ?? { cards: cards.value, frames: [] },
  )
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
  const signsAmong = (ids: readonly string[]) => signsOf(ids.map((id) => input.live.value[id]))
  /** The sessions' signs the drawn cards show, as a card or as a block zoomed out past reading. */
  const signs = computed(() => signsAmong(cards.value))
  /**
   * The signs the cards would show were every frame open: their places are kept, so a fold
   * moves no row of the strip, and the field under the hand that pressed it stays where it was.
   */
  const keptSigns = computed(() => signsAmong(drawable.value.cards))
  /**
   * Whether one of these cards is a hold with no work going on outside a chain: zoomed out
   * past telling the two apart, its block goes muted (`farFillOf`), and the key names that.
   * Where the camera cannot go out that far, as on a phone, no block ever goes muted, and the
   * key keeps no place for the word. The zoom stays the key's own to read, so the view
   * re-renders at no zoom.
   */
  const holdAmong = (ids: readonly string[]) =>
    input.farReachable() &&
    !input.inChain() &&
    ids.some((id) => {
      const item = input.item(id)
      if (!item) return false
      const marker = nodeMarkerState(item, input.ready().has(id))
      return farFillOf(marker, input.live.value[id]) === 'held'
    })
  /** A drawn card would go muted far out. */
  const holds = computed(() => holdAmong(cards.value))
  /** A card the field would draw were every frame open would: the key keeps that word's place. */
  const keptHolds = computed(() => holdAmong(drawable.value.cards))
  const hasEdges = computed(() => Boolean(input.drawn.value?.edges.length))
  /** A link the field would draw were every frame open: its place is kept. */
  const keepEdges = computed(() => {
    const ends = new Set([...drawable.value.cards, ...drawable.value.frames])
    return input
      .edges()
      .some((edge) => edge.kind !== 'parent' && ends.has(edge.from) && ends.has(edge.to))
  })
  return {
    anyMoving,
    drawableCards: computed(() => drawable.value.cards),
    hasEdges,
    holds,
    keepEdges,
    keptHolds,
    keptSigns,
    moving,
    signs,
    workingIn,
  }
}
