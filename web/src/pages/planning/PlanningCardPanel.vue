<script setup lang="ts">
/**
 * A Planning card in its panel: the board's and the one over another module's page are this one.
 *
 * The panel lives while any card is open and only the card inside it is keyed by `identity`, so
 * going from a card to a card closes nothing and opens nothing either. Every way of closing the
 * panel asks the card about its drafts first. The walk through cards is the host's trail, whose
 * Back, related opening and close the card is wired to here, the same way on every host.
 *
 * What else the card is read and written with is one object of the card's own props and
 * handlers, `card`, built by the host, because each host reads it from somewhere else: the board
 * from the space it holds, the overlay from one read of the card's space beside the card. Each is
 * bound by its name here rather than spread onto the card, so what reaches the card is a list the
 * reader and the style guard can both see.
 *
 * The card's code downloads on demand (`inspectorView`), so a card opened before it is resident
 * waits in the card's own frame, on every host alike. Until then there is no card to ask about
 * its drafts or to open another through, so the panel closes at once and leaves an opening to the
 * host.
 */
import { computed, shallowRef, useTemplateRef, watch } from 'vue'

import type { PlanningCardTrail } from '@/pages/planning/composables/usePlanningCardTrail.ts'
import PlanningCardDrawer from '@/pages/planning/PlanningCardDrawer.vue'
import { WorkItemInspector } from '@/pages/planning/utils/inspectorView.ts'

import type { InspectorReturn } from '@/widgets/work-item-inspector/utils/inspectorReturn.ts'

import type { PlanningReadModel } from '@/shared/api/planningModel.ts'

type InspectorProps = InstanceType<typeof WorkItemInspector>['$props']
/** The card's own props and handlers that its host decides; the trail gives it the rest. */
export type PlanningCardProps = Pick<
  InspectorProps,
  | 'agentsToken'
  | 'historyEvent'
  | 'kind'
  | 'onChain'
  | 'onChanged'
  | 'onFilter'
  | 'opensOn'
  | 'ownChain'
  | 'parent'
  | 'projectId'
  | 'questionAsked'
  | 'reference'
  | 'refreshToken'
  | 'resourceRef'
  | 'neighbours'
  | 'timing'
  | 'triageFocus'
  | 'triagePlace'
  | 'spaceReading'
  | 'workflow'
  | 'writable'
> & {
  board?: PlanningReadModel | null
  forcedRead?: number
  /** The card's `question-taken`, by a name a host's object can write without quotes. */
  onQuestionTaken?: InspectorProps['onQuestion-taken']
  onTriageDecided?: InspectorProps['onTriage-decided']
  onVisit?: InspectorProps['onVisit']
}

const props = defineProps<{
  /** What the card is read and written with; null while no card is open. */
  card: PlanningCardProps | null
  /** Which card is on show, across its project and space; it keys the card. */
  identity: string
  /** The panel's name: the card's title, or its reference until the title is read. */
  label: string
  trail: PlanningCardTrail
  embedded?: boolean
  move?: { reference: string; state: string; taken: () => void }
  suspended?: boolean
}>()

/** The card, once its code is resident: before that it exposes nothing. */
const inspector = useTemplateRef<Partial<InstanceType<typeof WorkItemInspector>>>('inspector')

const shown = computed(() => props.card !== null)
const canGoBack = computed(() => props.trail.canGoBack.value)
const returnTo = computed(() => props.trail.returning.value)
/** A card opened from the one on show steps onto the trail, with where this one was left. */
function openRelated(reference: string, left: InspectorReturn) {
  props.trail.openItem(reference, true, left)
}

/** Closing the panel is the card's to decide, after its drafts; a card still downloading has none. */
const close = () => (inspector.value?.close ? inspector.value.close() : props.trail.closeItem())

/**
 * Another card of the space, opened from the one on show through its departure — its draft guard
 * and its Back. False while no card is on show or its code is still on its way, and the host
 * opens it itself.
 */
function openFrom(reference: string, before?: () => void): boolean {
  const departure = inspector.value?.openFrom
  if (!departure) return false
  if (reference === props.card?.reference) before?.()
  else departure(reference, before)
  return true
}

const transitionRequest = shallowRef<{ reference: string; state: string } | null>(null)
const requestedState = computed(() => {
  const pending = props.move ?? transitionRequest.value
  return pending?.reference === props.card?.reference ? pending?.state : null
})
watch(
  () => props.card?.reference,
  (reference) => {
    if (reference !== transitionRequest.value?.reference) transitionRequest.value = null
  },
)

function requestMove(move: { reference: string; state: string }) {
  const request = () => {
    transitionRequest.value = move
  }
  if (!openFrom(move.reference, request)) {
    request()
    props.trail.openItem(move.reference)
  }
}

const dirty = computed(() => inspector.value?.dirty ?? false)
/** The card's own record, once read: a host that holds no space knows the item by it alone. */
const shownItem = computed(() => inspector.value?.item ?? null)
function takeMove() {
  if (props.move) props.move.taken()
  else transitionRequest.value = null
}
const pendingMove = computed(() =>
  transitionRequest.value ? { ...transitionRequest.value, taken: takeMove } : undefined,
)
defineExpose({ close, openFrom, dirty, requestMove, pendingMove, shownItem })
</script>

<template>
  <PlanningCardDrawer
    :embedded="embedded"
    :content-key="identity"
    :open="shown"
    :label="label"
    @close="close"
  >
    <WorkItemInspector
      v-if="card"
      ref="inspector"
      :key="identity"
      :embedded="embedded"
      :suspended="suspended"
      :reference="card.reference"
      :resource-ref="card.resourceRef"
      :project-id="card.projectId"
      :can-go-back="canGoBack"
      :return-to="returnTo"
      :refresh-token="card.refreshToken"
      :board="card.board"
      :forced-read="card.forcedRead"
      :agents-token="card.agentsToken"
      :workflow="card.workflow"
      :space-reading="card.spaceReading"
      :writable="card.writable"
      :parent="card.parent"
      :own-chain="card.ownChain"
      :opens-on="card.opensOn"
      :kind="card.kind"
      :history-event="card.historyEvent"
      :timing="card.timing"
      :neighbours="card.neighbours"
      :question-asked="card.questionAsked"
      :triage-place="card.triagePlace"
      :triage-focus="card.triageFocus"
      :transition-request="requestedState"
      @triage-decided="card.onTriageDecided"
      @transition-request-taken="takeMove"
      @back="trail.goBack"
      @changed="card.onChanged"
      @chain="card.onChain"
      @close="trail.closeItem"
      @filter="card.onFilter"
      @open="openRelated"
      @question-taken="card.onQuestionTaken"
      @visit="card.onVisit"
    />
  </PlanningCardDrawer>
</template>
