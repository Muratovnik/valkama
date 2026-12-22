<script setup lang="ts">
/**
 * The Planning module's own surface: which space is open, and what is in it.
 *
 * Two boundaries meet here and neither owns the other. The scope answers which
 * space this is and whether it narrows to one project, and the Kernel who may
 * write — that is scope and ownership. Planning's own boundary answers what is in the space.
 * Keeping the second out of the Kernel projection is what let Kanban stop being
 * the model: `/api/planning` returns the workflow, the items and the links, and
 * each view projects what it needs from that one answer.
 *
 * Which item is open is in the route, not here (`usePlanningRouteSelection`),
 * which is what makes an item linkable.
 *
 * The local trail holds navigation depth (`usePlanningCardTrail`); the route holds
 * the item's identity.
 * Each step of the trail also holds where its card was left, which the card
 * hands over as it opens another, so Back reopens it there and not at its top.
 * The panel lives as long as any item is open and only the card inside it is
 * keyed by the item: going from a card to a card closes nothing, so it opens
 * nothing either.
 * Nor does the panel wait for the space: a card its address names opens and
 * reads its own record beside the space's first read, which carries every item
 * of the space, and what the card takes from the space — its parent's
 * reference, the states it may move to — comes in when the space does.
 * The route also holds how the space is looked at: the view, the chain every
 * view is narrowed to, whether the board is grouped by goal, and the filter,
 * which the workspace owns and writes back within the manifest's bound. A saved
 * view is that state under a name, kept for the space it was saved in.
 *
 * So the bar over the views stands while a space is read, first or after a switch,
 * and only the stage under it waits. It used to give way to a page that said
 * «Loading», which took the view away for as long as the read ran.
 */
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useAnsweredItems } from '@/pages/planning/composables/useAnsweredItems.ts'
import { useOpenCardModel } from '@/pages/planning/composables/useOpenCardModel.ts'
import { usePlanningCardTrail } from '@/pages/planning/composables/usePlanningCardTrail.ts'
import {
  chainTarget,
  groupingOf,
  viewOf,
  withGrouping,
} from '@/pages/planning/composables/usePlanningChainScope.ts'
import { usePlanningChainView } from '@/pages/planning/composables/usePlanningChainView.ts'
import { usePlanningComposer } from '@/pages/planning/composables/usePlanningComposer.ts'
import { usePlanningDownloads } from '@/pages/planning/composables/usePlanningDownloads.ts'
import { usePlanningMoves } from '@/pages/planning/composables/usePlanningMoves.ts'
import { usePlanningPortfolio } from '@/pages/planning/composables/usePlanningPortfolio.ts'
import {
  showPlanningCard,
  usePlanningReferenceLinks,
} from '@/pages/planning/composables/usePlanningReferenceLinks.ts'
import { usePlanningRouteSelection } from '@/pages/planning/composables/usePlanningRouteSelection.ts'
import { usePlanningSubscription } from '@/pages/planning/composables/usePlanningSubscription.ts'
import PlanningCardPanel from '@/pages/planning/PlanningCardPanel.vue'
import type { PlanningCardProps } from '@/pages/planning/PlanningCardPanel.vue'
import PlanningPortfolioFrame from '@/pages/planning/PlanningPortfolioFrame.vue'
import PlanningWorkspace from '@/pages/planning/PlanningWorkspace.vue'
import type { PlanningViewMode } from '@/pages/planning/PlanningWorkspace.vue'
import { moveFailure } from '@/pages/planning/utils/moveFailure.ts'
import { readingModel } from '@/pages/planning/utils/readingModel.ts'
import { withoutUnreadValues } from '@/pages/planning/utils/savedViewReads.ts'

import { provideDefaultProject } from '@/widgets/work-item-inspector/utils/memorySource.ts'

import { useComposerWorkflow } from '@/features/work-item-compose/useComposerWorkflow.ts'
import WorkItemComposer from '@/features/work-item-compose/WorkItemComposer.vue'

import type { WorkFilterToken } from '@/entities/work-item/utils/workFilter.ts'

import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import { CutoverPendingError, fetchPlanning } from '@/shared/api/planningApi.ts'
import type { PlanningConnectionState } from '@/shared/api/planningApi.ts'
import type { PlanningReadModel } from '@/shared/api/planningModel.ts'
import type { PlatformContextReady } from '@/shared/api/platformApiTypes.ts'
import type { EntityRef } from '@/shared/api/platformEntityRef.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import type { OperatingScope, PlatformRoute } from '@/shared/api/platformRoute.ts'
import { uiError, uiLoading, uiUnavailable } from '@/shared/api/platformUiState.ts'
import type { PlatformUiState } from '@/shared/api/platformUiState.ts'
import {
  beginResource,
  cancelResource,
  createResource,
  holdsResource,
  rejectResource,
  resolveResource,
} from '@/shared/api/resourceState.ts'
import { historyEventId } from '@/shared/api/turnResultApi.ts'
import { failureMessage, typedFailure } from '@/shared/api/typedFailure.ts'
import type { NoticeKind } from '@/shared/lib/notice.ts'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'

const props = defineProps<{
  context: PlatformContextReady | null
  primaryWriteScopeId: string | null
  route: PlatformRoute
  scope: OperatingScope
  /** The planning manifest's bound on the route state. */
  stateBytes: number
  composerSuspended?: boolean
  /** The context has not answered yet, so no store is known to be writable or not. */
  contextLoading?: boolean
  /** Card shown beside this exact board by the workspace. */
  openCard?: string
  /** An address asked the open card to go to its waiting question. */
  questionAsked?: boolean | string
  requestsOpen?: boolean
  suspended?: boolean
}>()

const emit = defineEmits<{
  /** The space's own stream, or null when no space is open and the shell's own connection speaks. */
  'connection': [state: PlanningConnectionState | null]
  'entity': [entity?: EntityRef]
  /** Search every project for this text: the finder is the app's, not the module's. */
  'find': [text: string]
  'go': [route: PlatformRoute]
  'notice': [message: string, kind?: NoticeKind]
  'open-space': [space: PlanningSpaceRef]
  'question-taken': []
  /** Open the questions window on what waits for the owner in this scope. */
  'requests': [scope: QuestionScope]
  'state': [state: Record<string, string | number | boolean>]
}>()

const { t } = useI18n()

const {
  externalProject,
  listedSpace,
  open,
  openIdentity,
  projectId,
  selection: routeSelection,
  space: boundSpace,
  spaceResourceRef: boundSpaceResourceRef,
  workspaceProject,
} = usePlanningRouteSelection({
  route: () => props.route,
  scope: () => props.scope,
  context: () => props.context,
})
provideDefaultProject(() => projectId.value === undefined)

const view = computed<PlanningViewMode>(() => viewOf(props.route.state))
const grouping = computed(() => groupingOf(props.route.state))
/** The space a saved view belongs to: the store and the key, which the project does not change. */
const viewPlace = computed(() =>
  boundSpace.value ? `${boundSpace.value.data_scope_id}:${boundSpace.value.space_key}` : '',
)

/**
 * The key of the space the address names, when this workstation has no such space.
 * It can never load, so the page offers the spaces that do exist.
 */
const missingSpace = computed(() => {
  const scope = props.scope
  return scope.kind !== 'space' || props.context === null || listedSpace.value
    ? null
    : scope.space_ref.space_key
})
const portfolioShown = computed(() => props.scope.kind === 'global' || missingSpace.value !== null)

const directory = usePlanningPortfolio()

// After an answer or a visit to a board the waiting counts may have changed.
watch([() => props.requestsOpen, () => props.suspended], ([open, hidden], [wasOpen, wasHidden]) => {
  if (!open && !hidden && (wasOpen || wasHidden) && portfolioShown.value) void directory.load()
})
/**
 * The panel reads the status. Keep the model beside it so status changes do not
 * copy the whole space into the panel's payload.
 */
const resource = shallowRef(createResource<PlanningReadModel>())
/** The space as read, with what the store has since answered about its items. */
const model = useAnsweredItems(computed(() => resource.value.data))
usePlanningDownloads(view, model)
const stale = computed(() => resource.value.status === 'refreshing')
const planning = ref<PlatformUiState>(uiLoading())
/** A space the route cannot bind is not loaded by asking again. */
const planningRetryable = computed(() => routeSelection.value.status !== 'unavailable')
const version = ref(0)
/**
 * Moves with `version` once the space has been drawn, and is what the open card reads again on.
 * A card its address opens reads beside the space's first read rather than after it, so that
 * read answers nothing the card has not just read itself, and the card is not asked twice.
 */
const cardVersion = ref(0)
const forcedRead = ref(0)
let manualRead: number | undefined
/** The space answered again; the card hears it only when it is news to what was drawn. */
function spaceAnswered(drawn: boolean) {
  version.value += 1
  if (drawn) cardVersion.value += 1
}
/** Moves when an agent changed: an open card reads again, and nothing else does. */
const agentsVersion = ref(0)

const trail = usePlanningCardTrail({ open: () => open.value, show })
const { closeItem, openItem, reset: resetTrail } = trail
const { composerOpen, itemCreated, openComposer } = usePlanningComposer({
  canOpen: () => writable.value && !portfolioShown.value,
  hidden: () => Boolean(props.composerSuspended || props.suspended),
  space: () => boundSpace.value,
  refresh: loadPlanning,
  show,
  notify: (reference) => emit('notice', t('compose.created', { reference }), 'done'),
})
const { workflow: externalWorkflow, retry: retryComposerContext } = useComposerWorkflow(
  () => {
    const source = listedSpace.value
    const project = externalProject.value
    if (!composerOpen.value || !source || !project?.space_key) return null
    return {
      data_scope_id: source.data_scope_id,
      space_key: project.space_key,
      project: project.project_id,
    }
  },
  (error) => {
    const message = failureMessage(typedFailure(error))
    emit('notice', t(message.key, message.params ?? {}))
  },
)

const planningKey = computed(() =>
  JSON.stringify([props.scope, boundSpace.value, routeSelection.value.status]),
)

/**
 * The bound space is the confirmed writable primary store. Writes reach that
 * store alone, and so does the chain endpoint, which is why an attached store's
 * card has no chain and a chain its address names is refused the same way.
 */
const primaryStore = computed(
  () =>
    props.scope.kind === 'space' && props.primaryWriteScopeId === boundSpace.value?.data_scope_id,
)

const {
  branch: chainBranch,
  chain: chainScope,
  closed: chainClosed,
  exitBranch,
  failure: chainFailure,
  narrow,
  own: ownChain,
  pending: chainPending,
  retry: retryChain,
  setClosed: setChainClosed,
  show: showChain,
  shown: chainShown,
} = usePlanningChainView({
  state: () => props.route.state,
  open: () => open.value,
  close: () => closeItem(),
  // The address names the space before the context says which store is the primary, and a
  // chain asked for then would be refused for a store not yet known: it waits for both.
  space: () => (boundSpace.value === undefined || props.context === null ? '' : planningKey.value),
  primary: () => primaryStore.value,
  spaceItems: () => model.value?.work_items ?? null,
  version: () => version.value,
  notice: (message) => emit('notice', message),
  write: (state) => emit('state', state),
})

/**
 * An address holding a value this build does not read — a grouping, a view or a filter value
 * a build before this one wrote — is written again without it, as a chain it cannot name is
 * above, so the address says what the views show and a view saved from it keeps no such value.
 * A chain that cannot be named goes first: its refusal says so, and its write comes back here.
 */
watch(
  () => props.route.state,
  (state) => {
    if (chainTarget(state).status === 'invalid') return
    const read = withoutUnreadValues(state)
    if (read !== null) emit('state', read)
  },
  { immediate: true },
)

const { openRecord, parent } = useOpenCardModel(model, open)
const panel = useTemplateRef<InstanceType<typeof PlanningCardPanel>>('panel')
/** The workspace owns the filter; the card's label chips reach it here. */
const workspace = useTemplateRef<InstanceType<typeof PlanningWorkspace>>('workspace')
const triageFocus = ref<string | null>(null)
function nextTriage(reference: string | null) {
  triageFocus.value = reference
  if (reference) openItem(reference)
  else {
    workspace.value?.endReview()
    closeItem()
  }
}
watch(open, (reference) => {
  if (reference !== triageFocus.value) triageFocus.value = null
})
watch(open, (reference, previous) => {
  if (!reference && previous)
    nextTick(() => {
      if (!open.value) workspace.value?.returnToList()
    })
})
const filterFromCard = (token: WorkFilterToken) => workspace.value?.toggleFilter(token)

const selectedId = computed(() => openRecord.value?.work_item_id ?? null)
const shownCardId = computed(
  () =>
    selectedId.value ??
    model.value?.work_items.find((item) => item.reference === props.openCard)?.work_item_id ??
    null,
)

/** A detached card still belongs to the board that supplies its workflow and actions. */
function forCard(reference: string) {
  return {
    model: model.value,
    move: panel.value?.pendingMove,
    inputs: {
      refreshToken: cardVersion.value,
      board: model.value,
      forcedRead: forcedRead.value,
      spaceReading: reading.value,
      agentsToken: agentsVersion.value,
      neighbours: workspace.value?.neighbours(reference),
      triageQueue: writable.value ? workspace.value?.triageQueue : null,
      triageFocus: reference === triageFocus.value,
      onTriageNext: nextTriage,
      onChanged: loadPlanning,
      onChain: showChain,
      onFilter: filterFromCard,
    },
  }
}

const shownCard = computed((): PlanningCardProps | null =>
  open.value && boundSpaceResourceRef.value
    ? {
        ...forCard(open.value).inputs,
        reference: open.value,
        historyEvent: historyEventId(props.route.state?.history_event, open.value),
        resourceRef: boundSpaceResourceRef.value,
        projectId: workspaceProject.value,
        workflow: model.value?.workflow ?? null,
        writable: writable.value,
        parent: parent.value,
        ownChain: ownChain.value,
        kind: openRecord.value?.kind,
        timing: openRecord.value?.timing,
        questionAsked: props.questionAsked,
        onQuestionTaken: () => emit('question-taken'),
      }
    : null,
)

/**
 * Whether the page holds this space, or its read failed. The stream waits for the read
 * and opens with the revision it answered, so its first frame is not the same model
 * again — built twice at once on the server and parsed twice here. What changed after
 * the read, the stream still sends; after a failed read, it sends the space itself.
 */
const spaceRead = computed(() => {
  const read = resource.value
  return read.key === planningKey.value || (read.status === 'error' && read.pendingKey === null)
})
// Only a space the context lists can be read or streamed.
const streamTarget = computed(() => {
  const space = boundSpace.value
  if (space === undefined || props.context === null || missingSpace.value !== null) return null
  return projectId.value === undefined ? { ...space } : { project: projectId.value, ...space }
})
// A hidden board keeps its model and resumes from that revision when shown.
const openStreamTarget = computed(() =>
  !props.suspended && spaceRead.value ? streamTarget.value : null,
)
const { connection: liveConnection, reconnect } = usePlanningSubscription(
  openStreamTarget,
  (next, returning) => {
    const key = planningKey.value
    // A frame equal to the space the page holds is no news. The stream already leaves out
    // the model the read answered; this keeps any other copy of it from reading an open
    // card twice. Back from a dropped connection it is news whatever it says: what the
    // space does not carry, a question or a history, may have moved while the page was away.
    if (!returning && holdsResource(resource.value, key, next)) return
    // The stream supersedes the pending space read and takes over its manual refresh.
    if (
      returning ||
      (resource.value.pendingKey === key && manualRead === resource.value.generation)
    )
      forcedRead.value++
    const drawn = returning || model.value !== null
    resource.value = beginResource(resource.value, key)
    resource.value = resolveResource(resource.value, resource.value.generation, key, next)
    spaceAnswered(drawn)
  },
  () => {
    agentsVersion.value += 1
  },
  () => model.value?.revision,
)
watch(
  [liveConnection, streamTarget, () => !props.suspended],
  ([state, target, visible]) => emit('connection', !target || visible === false ? null : state),
  { immediate: true },
)

async function loadPlanning(forceCard = false) {
  // Until the spaces are read the page stays as it starts, loading: see `streamTarget`.
  if (props.context === null) return
  const target = streamTarget.value
  const key = planningKey.value
  resource.value = beginResource(resource.value, key)
  const generation = resource.value.generation
  if (forceCard) manualRead = generation
  if (routeSelection.value.status === 'unavailable' || target === null) {
    resource.value = { ...cancelResource(resource.value), data: null }
    planning.value = uiUnavailable(t('platform.planning.otherSpace'))
    return
  }
  if (model.value === null) planning.value = uiLoading()
  try {
    const next = await fetchPlanning(target)
    if (generation !== resource.value.generation) return
    if (forceCard) forcedRead.value++
    spaceAnswered(model.value !== null)
    if (next.planning_space === null) {
      resource.value = { ...cancelResource(resource.value), data: null }
      planning.value = uiUnavailable(t('workItem.noSpace'))
      return
    }
    resource.value = resolveResource(resource.value, generation, key, next)
  } catch (error) {
    if (generation !== resource.value.generation) return
    if (error instanceof CutoverPendingError) {
      resource.value = { ...cancelResource(resource.value), data: null }
      planning.value = uiUnavailable(t('workItem.cutoverPending'))
      return
    }
    const message = failureMessage(typedFailure(error))
    const reason = t(message.key, message.params ?? {})
    resource.value = rejectResource(resource.value, generation, key, reason)
    if (model.value === null) {
      composerOpen.value = false
      planning.value = uiError(reason)
    } else emit('notice', reason)
  }
}

// Opening a card leaves the space's read key unchanged.
const readKey = computed(() =>
  JSON.stringify([props.scope, boundSpace.value, props.context?.spaces]),
)

watch(
  readKey,
  () => {
    resetTrail()
    composerOpen.value = false
    directory.invalidate()
    void loadPlanning()
    if (portfolioShown.value) void directory.load()
  },
  { immediate: true },
)

/**
 * A bound space is being read and nothing of it is drawn yet. Nothing of the space it
 * replaces is drawn either: the views read a space with nothing in it.
 */
const reading = computed(
  () =>
    model.value === null && planning.value.status === 'loading' && boundSpace.value !== undefined,
)
const writable = computed(() => primaryStore.value && (model.value !== null || reading.value))

onBeforeUnmount(() => {
  resource.value = cancelResource(resource.value)
})

function show(reference: string | null) {
  showPlanningCard(boundSpace.value, reference, writable.value, emit)
}

// References written in this space's texts open its items (see the composable).
usePlanningReferenceLinks(boundSpace, model, primaryStore, openFromPage)

/**
 * What this layer answers while a card is open is a document standing beside it, and the
 * card answers for leaving itself: its draft guard first, then Back to where it was left.
 */
function openFromPage(reference: string) {
  if (!panel.value?.openFrom(reference)) openItem(reference)
}

/** Another view of the same field: a chain the route names narrows that one too. */
const setView = (mode: PlanningViewMode) => emit('state', { ...props.route.state, view: mode })

/**
 * A move on the board changes state according to the workflow.
 * A refused move is reported and the space re-read, so the tile goes
 * back to where the store still says it is rather than lying about the drop.
 * `shownModel` is the space with the moves still on their way drawn in, which is
 * what the views read.
 */
const {
  confirmed: confirmedBoardMoves,
  model: shownModel,
  place: placeItem,
} = usePlanningMoves({
  model,
  failure: (error) => moveFailure(error, t),
  notice: (message) => emit('notice', message),
  requestMove: (move) => panel.value?.requestMove(move),
  reload: loadPlanning,
  space: viewPlace,
  unwritable: () => (writable.value ? null : t('platform.coreWrites.primaryOwnerRequired')),
})

async function refresh() {
  if (portfolioShown.value) {
    await directory.load()
    if (!['empty', 'ready'].includes(directory.state.value.status))
      throw new Error('Planning directory refresh failed')
    return
  }
  await loadPlanning(true)
  if (resource.value.status !== 'ready' || resource.value.data === null || resource.value.error)
    throw new Error('Planning refresh failed')
  reconnect()
}

const scopeTarget = computed(() => workspace.value?.scopeTarget ?? null)
const keyView = computed(() => workspace.value?.stageView)
defineExpose({ scopeTarget, forCard, openComposer, refresh, selectedId, writable, keyView })
</script>

<template>
  <PlanningPortfolioFrame
    v-if="portfolioShown"
    :portfolio="directory.state.value"
    :missing-space="missingSpace"
    @retry="directory.load"
    @go="emit('go', $event)"
    @open-space="(space) => emit('open-space', space)"
    @requests="emit('requests', $event)"
  />

  <div
    v-else-if="model || reading"
    class="planning-workspace-shell"
  >
    <PlanningWorkspace
      ref="workspace"
      :model="shownModel ?? model ?? readingModel"
      :project="projectId"
      :reading="!model"
      :creating="composerOpen && !model"
      :route-state="route.state"
      :state-bytes="stateBytes"
      :view-place="viewPlace"
      :space-ref="boundSpace"
      :chain="chainScope"
      :chain-branch="chainBranch"
      :chain-pending="chainPending"
      :chain-closed="chainClosed"
      :chain-failure="chainFailure"
      :graph-focus="chainShown"
      :grouping="grouping"
      :confirmed-board-moves="confirmedBoardMoves"
      :selected-id="shownCardId"
      :stale="stale"
      :version="version"
      :view="view"
      :writable="writable"
      :access-pending="contextLoading"
      @chain-closed="setChainClosed"
      @retry-chain="retryChain"
      @create="openComposer"
      @cancel-create="composerOpen = false"
      @fields-changed="loadPlanning"
      @exit-chain="narrow(null)"
      @exit-branch="exitBranch"
      @find="(text) => emit('find', text)"
      @group="(next) => emit('state', withGrouping(route.state, next))"
      @open="(reference) => openItem(reference)"
      @open-space="(space) => emit('open-space', space)"
      @place="placeItem"
      @show-chain="(reference) => narrow({ reference, scope: 'chain' })"
      @state="(state) => emit('state', state)"
      @view="setView"
    />

    <PlanningCardPanel
      ref="panel"
      :identity="openIdentity"
      :label="openRecord?.title || open || ''"
      :trail="trail"
      :card="shownCard"
    />
  </div>
  <main
    v-else
    class="planning-frame"
    tabindex="-1"
    data-scroll-owner="planning-state"
    :aria-label="t('modules.planning')"
  >
    <div class="planning-frame-content">
      <PlatformStatePanel
        :state="planning"
        :retryable="planningRetryable"
        @retry="loadPlanning"
      />
    </div>
  </main>

  <WorkItemComposer
    v-if="model?.planning_space"
    :key="`${boundSpace?.data_scope_id ?? ''}:${boundSpace?.space_key ?? ''}`"
    :open="composerOpen"
    :suspended="composerSuspended"
    :space="model.planning_space.planning_space_id"
    :space-key="model.planning_space.key"
    :workflow="model.workflow"
    :items="model.work_items"
    :projects="model.planning_space.projects"
    :external-project="externalProject"
    :external-workflow="externalWorkflow"
    :project="workspaceProject"
    @close="composerOpen = false"
    @created="itemCreated"
    @retry-context="retryComposerContext"
  />
</template>

<style scoped src="./planning-frame.css"></style>

<style scoped>
.planning-workspace-shell {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
</style>
