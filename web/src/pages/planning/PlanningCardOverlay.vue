<script setup lang="ts">
/**
 * A Planning card opened over another module's page, which stays as it was under it.
 *
 * The address names the card as the board's does, as the work-item entity of the module's own
 * route, so Back closes it and a reload reopens it over the same view. The card is the board's
 * card: it reads its own record, and what it takes from its space — the states it may move to,
 * its parent, the labels a label is attached from — comes from one read of that space beside it,
 * into places the card already holds for them, as it does on the board.
 *
 * The card opens in its own space whatever the page stands in, as a reference press found it.
 *
 * A space that cannot be read is said as the board says it, in the board's words, and the card
 * stays: it reads and writes its own record without the space, so a field such as the priority
 * keeps working, and the state, whose moves only the space knows, is shown and not offered.
 *
 * A route to an exact event opens the card on System events. A different card opens on its overview.
 *
 * The graph and a label filter open Work in the card's space. Back restores this card
 * over the report with its route state.
 */
import { computed, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useOpenCardModel } from '@/pages/planning/composables/useOpenCardModel.ts'
import { usePlanningCardTrail } from '@/pages/planning/composables/usePlanningCardTrail.ts'
import { withBranch, withChain } from '@/pages/planning/composables/usePlanningChainScope.ts'
import {
  showPlanningCard,
  usePlanningReferenceLinks,
} from '@/pages/planning/composables/usePlanningReferenceLinks.ts'
import PlanningCardPanel from '@/pages/planning/PlanningCardPanel.vue'
import type { PlanningCardProps } from '@/pages/planning/PlanningCardPanel.vue'
import type PlanningModuleSurface from '@/pages/planning/PlanningModuleSurface.vue'

import { provideDefaultProject } from '@/widgets/work-item-inspector/utils/memorySource.ts'
import { provideRetainedCard } from '@/widgets/work-item-inspector/utils/useDraftGuard.ts'
import type { InspectorSection } from '@/widgets/work-item-inspector/utils/useInspectorSections.ts'

import {
  EMPTY_WORK_FILTER,
  filterRouteState,
  toggleToken,
} from '@/entities/work-item/utils/workFilter.ts'
import type { WorkFilterToken } from '@/entities/work-item/utils/workFilter.ts'

import { CutoverPendingError, fetchPlanning } from '@/shared/api/planningApi.ts'
import type { WorkItemChain } from '@/shared/api/planningChainApi.ts'
import type { PlanningReadModel } from '@/shared/api/planningModel.ts'
import { planningSpaceRoute } from '@/shared/api/planningTarget.ts'
import type { PlatformContextReady } from '@/shared/api/platformApiTypes.ts'
import type { EntityRef } from '@/shared/api/platformEntityRef.ts'
import {
  inPrimaryStore,
  planningSpaceEntity,
  planningWorkItemEntity,
  resolvePlanningRouteSelection,
  sameSpace,
} from '@/shared/api/platformPlanningRefs.ts'
import type { OperatingScope, PlatformRoute } from '@/shared/api/platformRoute.ts'
import { historyEventId } from '@/shared/api/turnResultApi.ts'
import { failureMessage, typedFailure } from '@/shared/api/typedFailure.ts'
import { referenceSpaceKey } from '@/shared/lib/referenceLinks.ts'
import { provideOverlayScope } from '@/shared/ui/overlayScope.ts'

const props = defineProps<{
  context: PlatformContextReady | null
  /** The module route's entity: a work item opens its card, anything else nothing. */
  entity: EntityRef | undefined
  primaryWriteScopeId: string | null
  scope: OperatingScope
  /** A board still mounting owns the space read too. Only an absent board leaves it to the card. */
  board?:
    | (ReturnType<InstanceType<typeof PlanningModuleSurface>['forCard']> & { show: () => void })
    | null
  embedded?: boolean
  /** The item reference and event id named by the page's address. */
  historySelection?: string | number | boolean
  /** The section a card the page opened shows first; null for the card's own first. */
  opensOn?: InspectorSection | null
  /** An address asked the open card to go to its waiting question. */
  questionAsked?: boolean | string
  retained?: boolean
  suspended?: boolean
}>()

const emit = defineEmits<{
  /** Another card of the space, or none: the module's route names it. */
  'entity': [entity?: EntityRef]
  /** A place only the board has, such as a chain on its graph. */
  'go': [route: PlatformRoute]
  /** The card's space could not be read, in the words the board says it with. */
  'notice': [message: string]
  'question-taken': []
  /** Another card in this one's place, as the view behind is read on; none once it is read out. */
  'turn': [entity?: EntityRef]
}>()

const { t } = useI18n()
if (props.retained) provideRetainedCard()
// A card embedded in a module already shares that module’s dialog scope.
const suspendedDialog = props.retained
  ? provideOverlayScope(() => Boolean(props.suspended))
  : undefined

/**
 * The card the entity names, and the project its Memory is asked in: the page's own where the
 * page stands in the card's space and narrows to a project, else the space's default one.
 */
const bound = computed(() => {
  const selection = resolvePlanningRouteSelection(props.entity)
  if (props.entity?.kind !== 'work-item' || selection.status !== 'ready') return null
  const item = selection.work_item_ref
  if (!item) return null
  const { scope } = props
  const own =
    scope.kind === 'space' && sameSpace(scope.space_ref, item.space_ref)
      ? scope.project_ref?.project_id
      : undefined
  const listed = props.context?.spaces.find((space) => sameSpace(space, item.space_ref))
  return {
    projectId: own ?? listed?.default_project ?? '',
    defaultProject: own === undefined,
    item,
  }
})

provideDefaultProject(() => bound.value?.defaultProject ?? false)
const open = computed(() => bound.value?.item.reference ?? null)
const historyEvent = computed(() =>
  open.value ? historyEventId(props.historySelection, open.value) : undefined,
)
const space = computed(() => bound.value?.item.space_ref)
const resourceRef = computed(() => (space.value ? planningSpaceEntity(space.value) : undefined))
const identity = computed(() =>
  bound.value
    ? `${bound.value.projectId}:${bound.value.item.space_ref.data_scope_id}:${bound.value.item.space_ref.space_key}:${bound.value.item.reference}`
    : '',
)
/** Writes reach the primary store alone, as they do from the board. */
const writable = computed(() =>
  inPrimaryStore(props.primaryWriteScopeId, space.value?.data_scope_id),
)

/** The card's space, read once per space it opens in and again after the card changed it. */
const snapshot = shallowRef<PlanningReadModel | null>(null)
const model = computed(() =>
  props.board === undefined ? snapshot.value : (props.board?.model ?? null),
)
const reading = ref(false)
const spaceKey = computed(() => (bound.value ? JSON.stringify(bound.value.item.space_ref) : ''))
let generation = 0
async function readSpace() {
  generation += 1
  const asked = generation
  const target = bound.value
  if (!target) {
    snapshot.value = null
    reading.value = false
    return
  }
  reading.value = true
  try {
    const next = await fetchPlanning(target.item.space_ref)
    if (asked !== generation) return
    snapshot.value = next.planning_space ? next : null
    if (!next.planning_space) emit('notice', t('workItem.noSpace'))
  } catch (error) {
    if (asked !== generation) return
    snapshot.value = null
    emit('notice', spaceUnread(error))
  } finally {
    if (asked === generation) reading.value = false
  }
}
/** Why the space could not be read, as the board says it of the same read. */
function spaceUnread(error: unknown): string {
  if (error instanceof CutoverPendingError) return t('workItem.cutoverPending')
  const message = failureMessage(typedFailure(error))
  return t(message.key, message.params ?? {})
}
watch(
  [spaceKey, () => props.board !== undefined, () => !props.suspended] as const,
  ([key, owned, visible], [oldKey]) => {
    if (key !== oldKey || owned) snapshot.value = null
    if (owned) {
      generation += 1
      reading.value = false
    } else if (visible !== false) void readSpace()
  },
  { immediate: true },
)

const { openRecord, parent } = useOpenCardModel(model, open)

function show(reference: string | null) {
  showPlanningCard(space.value, reference, writable.value, emit)
}
// A retained editor opens a separate tab. Its own history must not point back
// to itself when the reader returns to it.
const trail = usePlanningCardTrail({ open: () => (props.retained ? null : open.value), show })
// Closed from outside the card, by Back or by another module: the walk ends with it.
watch(open, (reference) => {
  if (reference === null) trail.reset()
})

const panel = useTemplateRef<InstanceType<typeof PlanningCardPanel>>('panel')

// References to the card's space open in the card, through its departure and onto its trail.
usePlanningReferenceLinks(space, model, writable, (reference) => {
  if (!panel.value?.openFrom(reference)) trail.openItem(reference)
})

/** The chain on the board's graph, in the card's space: the overlay has no graph of its own. */
function showChain(chain: WorkItemChain, branch: string | null) {
  if (props.board) {
    props.board.inputs.onChain(chain, branch)
    props.board.show()
    return
  }
  const target = bound.value
  if (!target) return
  const state = withChain(undefined, { reference: chain.root.reference, scope: chain.scope })
  emit('go', {
    module_id: 'planning',
    scope: { kind: 'space', space_ref: target.item.space_ref },
    state: { ...withBranch(state, branch), view: 'graph' },
  })
}

function filterFromCard(token: WorkFilterToken) {
  if (props.board) {
    props.board.inputs.onFilter(token)
    props.board.show()
    return
  }
  const at = space.value
  if (!at) return
  emit('go', {
    ...planningSpaceRoute(at),
    state: filterRouteState(toggleToken(EMPTY_WORK_FILTER, token)),
  })
}

function turnTo(reference: string | null) {
  const at = space.value
  if (!at) return
  // Another space's card is read in its own space, so it cannot take this one's place.
  if (reference && referenceSpaceKey(reference) !== at.space_key) show(reference)
  else emit('turn', reference ? planningWorkItemEntity({ space_ref: at, reference }) : undefined)
}
/** The next card of the board's view, or of its triage review, shown in this card's own tab. */
function visitFrom(board: NonNullable<typeof props.board>) {
  return {
    onVisit: (reference: string) => turnTo(board.visit.go(reference)),
    onTriageDecided: (reference: string) => turnTo(board.visit.decide(reference)),
  }
}

/** The work item whose card is on show, by the id a sender of alerts knows it by. */
const selectedId = computed(() => openRecord.value?.work_item_id ?? null)

/** What the open card is read and written with here, from the one read of its space. */
const shownCard = computed((): PlanningCardProps | null =>
  open.value && resourceRef.value && bound.value
    ? {
        reference: open.value,
        resourceRef: resourceRef.value,
        projectId: bound.value.projectId,
        refreshToken: 0,
        workflow: model.value?.workflow ?? null,
        spaceReading: props.board === null || reading.value,
        writable: writable.value,
        parent: parent.value,
        kind: openRecord.value?.kind,
        timing: openRecord.value?.timing,
        questionAsked: props.questionAsked,
        opensOn: historyEvent.value ? 'activity' : (props.opensOn ?? null),
        historyEvent: historyEvent.value,
        onChanged: readSpace,
        ...props.board?.inputs,
        ...(props.board ? visitFrom(props.board) : {}),
        onChain: showChain,
        onFilter: filterFromCard,
        onQuestionTaken: () => emit('question-taken'),
      }
    : null,
)

const dirty = computed(() => panel.value?.dirty ?? false)
const close = () => panel.value?.close()
defineExpose({ selectedId, dirty, close, suspendedDialog })
</script>

<template>
  <PlanningCardPanel
    ref="panel"
    :embedded="embedded"
    :suspended="suspended"
    :move="board?.move"
    :identity="identity"
    :label="openRecord?.title || open || ''"
    :trail="trail"
    :card="shownCard"
  />
</template>
