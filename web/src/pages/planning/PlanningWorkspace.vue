<script setup lang="ts">
/**
 * One planning space, in whichever of the three views the operator chose.
 *
 * All three read the same answer. The Board era shipped a payload already
 * grouped into six lanes, so Kanban *was* the model and the list and the graph
 * each fetched again and took the grouping apart; here the workflow, the items
 * and the links arrive once and each view projects what it needs. That is why a
 * state renamed in the workflow renames a column, a row and a node together.
 *
 * A chain the route names narrows every view, not only the graph: the board and
 * the list draw its members and its root, with the same chip to leave it, and
 * switching views keeps it. The graph draws the scope itself, so it still gets
 * the whole space and the chain beside it.
 *
 * The filter is the workspace's too, and every view reads it: a mark clicked
 * on any of them reaches it as one token, the bar edits it, and the address
 * keeps it so a reload and Back come back to the same narrowing.
 */
import { computed, onBeforeUnmount, reactive, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useEventListener } from '@vueuse/core'

import { useBulkWindow } from '@/pages/planning/composables/useBulkWindow.ts'
import { useListVisit } from '@/pages/planning/composables/useListVisit.ts'
import { usePlanningCensus } from '@/pages/planning/composables/usePlanningCensus.ts'
import { VIEW_GROUPINGS } from '@/pages/planning/composables/usePlanningChainScope.ts'
import type { ViewGrouping } from '@/pages/planning/composables/usePlanningChainScope.ts'
import { usePlanningFilter } from '@/pages/planning/composables/usePlanningFilter.ts'
import { usePlanningReturn } from '@/pages/planning/composables/usePlanningReturn.ts'
import PlanningBulkEdit from '@/pages/planning/PlanningBulkEdit.vue'
import PlanningBulkUndo from '@/pages/planning/PlanningBulkUndo.vue'
import PlanningChainFailure from '@/pages/planning/PlanningChainFailure.vue'
import PlanningKeyHelp from '@/pages/planning/PlanningKeyHelp.vue'
import PlanningWorkspaceBar from '@/pages/planning/PlanningWorkspaceBar.vue'
import { graphView } from '@/pages/planning/utils/graphView.ts'
import { wasRestored } from '@/pages/planning/utils/lastWorkFilter.ts'
import { sortOf, withSort } from '@/pages/planning/utils/viewSortRoute.ts'

import type { GraphCameraMemory } from '@/widgets/work-item-graph/composables/useGraphCamera.ts'
import WorkItemBoard from '@/widgets/work-item-views/components/WorkItemBoard.vue'
import WorkItemList from '@/widgets/work-item-views/components/WorkItemList.vue'
import type { BoardMove, ConfirmedBoardMove } from '@/widgets/work-item-views/utils/boardOrder.ts'
import { orderedWork } from '@/widgets/work-item-views/utils/workOrder.ts'
import type { ViewSort } from '@/widgets/work-item-views/utils/workOrder.ts'

import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'
import { otherSpaceEndBriefs } from '@/entities/work-item/utils/otherSpaceEnds.ts'
import { taskShortcut } from '@/entities/work-item/utils/workCommands.ts'
import { filterTokens } from '@/entities/work-item/utils/workFilter.ts'

import type { WorkItemChain } from '@/shared/api/planningChainApi.ts'
import type { PlanningReadModel } from '@/shared/api/planningModel.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { uiLoading, uiReady } from '@/shared/api/platformUiState.ts'
import { termOf } from '@/shared/lib/textFold.ts'
import { useStandingName } from '@/shared/lib/useStateName.ts'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import { LOADING_DELAY_MS } from '@/shared/ui/loadingPresence.ts'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = defineProps<{
  model: PlanningReadModel
  /** The module's route state, where the filter is kept. */
  routeState: Record<string, string | number | boolean> | undefined
  stale: boolean
  /** The manifest's bound on that state. */
  stateBytes: number
  version: number
  view: PlanningViewMode
  /** The planning space whose saved views the bar offers. */
  viewPlace: string
  writable: boolean
  /** Which store can be written is not read yet. */
  accessPending?: boolean
  /** The chain the views are narrowed to, when the owner asked to see one. */
  chain?: WorkItemChain | null
  /** The branch of the chain the graph is framed on: a goal's reference, `''` for no goal. */
  chainBranch?: string | null
  /** The graph draws the chain's closed members too; the route keeps it. */
  chainClosed?: boolean
  /** The chain the route names could not be read; the views show the whole space. */
  chainFailure?: { message: string; retryable: boolean } | null
  /** The route names a chain whose first read is still in flight. */
  chainPending?: boolean
  /** Board moves confirmed by the write and the following read. */
  confirmedBoardMoves?: readonly ConfirmedBoardMove[]
  creating?: boolean
  /** Moves each time the card asks for the graph, which then takes focus. */
  graphFocus?: number
  /** How the address groups the views; a view that does not offer it draws none. */
  grouping?: ViewGrouping
  /** The project the scope narrows to; none while «All projects» is chosen. */
  project?: string
  /** The space is being read: the bar stands, and the stage says so in place of a view. */
  reading?: boolean
  selectedId?: string | null
  spaceRef?: PlanningSpaceRef
}>()

const emit = defineEmits<{
  'cancel-create': []
  'chain-closed': [closed: boolean]
  'create': []
  'exit-branch': []
  'exit-chain': []
  'fields-changed': []
  'find': [text: string]
  'group': [grouping: ViewGrouping]
  'open': [reference: string]
  'open-space': [space: PlanningSpaceRef]
  'place': [move: BoardMove]
  'retry-chain': []
  'show-chain': [reference: string]
  'state': [state: Record<string, string | number | boolean>]
  'view': [mode: PlanningViewMode]
}>()

/** The graph pulls in Vue Flow, which no other view needs on first paint. */
const WorkItemGraph = graphView.component
const cameraMemory: Record<'all' | 'chain', GraphCameraMemory> = { all: {}, chain: {} }

const workspace = ref<HTMLElement | null>(null)
const keyHelp = ref(false)

function workspaceShortcut(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing) return
  if (event.key === 'Escape' && !bar.value?.panelOpen) {
    if (!props.creating && !selectingOnBoard.value) return
    event.preventDefault()
    event.stopPropagation()
    if (props.creating) emit('cancel-create')
    else closeBulk()
    return
  }
  const command = taskShortcut(event, props.writable)
  if (command === null) return
  event.preventDefault()
  if (command === 'help') keyHelp.value = true
  else emit('create')
}

useEventListener(workspace, 'keydown', workspaceShortcut)

export type PlanningViewMode = 'graph' | 'kanban' | 'list'

/**
 * The view the stage draws, which trails the chosen one only while the graph's
 * code is still downloading.
 *
 * A switch to the graph keeps the board or the list on screen until the graph
 * can replace it, so the stage never blanks between the two. Once the download
 * has run for the loading delay the graph's own boundary takes the stage and
 * says it is loading, or that it failed and can be retried.
 */
const stageView = ref<PlanningViewMode>(props.view)
const { boardPicking, bulkOpen, bulkUndone, closeBulk, selectingOnBoard, undoBulk } = useBulkWindow(
  stageView,
  () => bar.value?.focusBulk(),
)
let releaseTimer: ReturnType<typeof setTimeout> | undefined
function releaseGraph() {
  clearTimeout(releaseTimer)
  if (props.view === 'graph') stageView.value = 'graph'
}
watch(
  () => props.view,
  (mode) => {
    clearTimeout(releaseTimer)
    if (mode !== 'graph' || graphView.ready.value) {
      stageView.value = mode
      return
    }
    releaseTimer = setTimeout(releaseGraph, LOADING_DELAY_MS)
    graphView.load().then(releaseGraph, releaseGraph)
  },
)
onBeforeUnmount(() => clearTimeout(releaseTimer))

const { locale, t } = useI18n()

/**
 * A space switch clears the filter where the switch is written, so it leaves
 * the address with the old space; Back to that space brings it back.
 */
const {
  filter,
  restore: restoreView,
  savedState,
  set: setFilter,
  stored: filterStored,
  toggle: toggleFilter,
} = usePlanningFilter({
  state: () => props.routeState,
  maxBytes: () => props.stateBytes,
  write: (state) => emit('state', state),
})
/** The grouping of each view: the address's where the view offers it, none elsewhere. */
const offered = (mode: PlanningViewMode) =>
  VIEW_GROUPINGS[mode].includes(props.grouping ?? 'none') ? (props.grouping ?? 'none') : 'none'
const boardGrouping = computed(() => offered('kanban'))
const boardFilter = computed(() => (boardPicking.value ? filter.value : undefined))
const listGrouping = computed(() => offered('list'))
/** The order the board and the list draw in, which the address keeps (`viewSortRoute`). */
const sort = computed(() => sortOf(props.routeState))
const setSort = (next: ViewSort) => emit('state', withSort(props.routeState, next))
const census = usePlanningCensus(() => ({
  chain: props.chain ?? null,
  filter: filter.value,
  grouping: boardGrouping.value,
  projects: props.model.planning_space?.projects,
  space: props.model.work_items,
  view: stageView.value,
  workflow: props.model.workflow,
}))
const {
  boardMatches,
  counted: countedItems,
  counts,
  filtered,
  matched: matchedItems,
  scope: scopeItems,
  visible: visibleItems,
} = census
/**
 * The list grouped by goal is a tree of the whole scope: what the filter let
 * through, with the path to it; by project, a row per project with its cards under
 * it. Grouped or not, and by either, it is another list, made anew.
 */
const listTree = computed(() => {
  const grouping = listGrouping.value
  if (grouping !== 'goal' && grouping !== 'project') return null
  return {
    filtered: filtered.value,
    grouping,
    projects: props.model.planning_space?.projects ?? null,
    scope: scopeItems.value,
    space: props.model.planning_space?.planning_space_id ?? '',
  }
})
/** The workflow's state categories in its own order: what the state facet offers. */
const categories = computed(() => [
  ...new Set((props.model.workflow?.states ?? []).map((state) => state.category)),
])
/** What the graph needs of a chain: who is in it, and what to call it. */
const graphChain = computed(() =>
  props.chain
    ? {
        members: props.chain.members.map((member) => member.work_item_id),
        reference: props.chain.root.reference,
        scope: props.chain.scope,
        total: countedItems.value.length,
      }
    : null,
)

/**
 * The branch of the chain the graph is framed on, as the chain's own answer
 * lists it — the members filed under that goal, or under none — and the goal
 * itself, which heads it when it is in the chain.
 */
const graphBranch = computed(() => {
  const chain = props.chain
  const branch = props.chainBranch
  if (!chain || branch === null || branch === undefined) return null
  const members = chain.members
    .filter((member) => (member.parent_reference ?? '') === branch)
    .map((member) => member.work_item_id)
  const head =
    branch === chain.root.reference
      ? chain.root.work_item_id
      : chain.members.find((member) => branch !== '' && member.reference === branch)?.work_item_id
  return { reference: branch, members, head: head ?? null }
})

/** What the items are narrowed by: the graph frames a new narrowing afresh, and only then. */
const graphFilter = computed(() => {
  if (!filtered.value) return ''
  return JSON.stringify([
    filterTokens(filter.value),
    termOf(filter.value.text),
    // How labels combine narrows nothing until there are two to combine.
    (filter.value.labels?.length ?? 0) > 1 ? filter.value.labelsMatch : undefined,
  ])
})

/** The whole space, or exactly one chain with the links the chain endpoint named. */
const graphScopeKind = computed(() => (props.chain ? 'chain' : 'all'))
const graphEdges = computed(() => props.chain?.edges ?? props.model.links)
/** Keep the graph's choice while the same space is shown as a list or board. */
const graphClosedBySpace = reactive(new Map<string, boolean>())
const graphSpaceId = () => props.model.planning_space?.planning_space_id ?? ''
const graphSpaceClosed = computed({
  get: () => graphClosedBySpace.get(graphSpaceId()) ?? false,
  set: (closed: boolean) => {
    graphClosedBySpace.set(graphSpaceId(), closed)
  },
})
/**
 * The far ends of the links with other spaces, which the graph stands in their spaces'
 * frames: narrowed by the same filter as the cards, and counted nowhere above the stage.
 */
const graphEnds = computed(() => {
  const all = otherSpaceEndBriefs(props.model)
  return { all, shown: filtered.value ? all.filter((end) => census.matches(end)) : all }
})

/** A visible graph carries its own chain exit. The workspace keeps it when no rows match. */
const chipChain = computed(() =>
  props.chain && (stageView.value !== 'graph' || matchedItems.value.length === 0)
    ? { reference: props.chain.root.reference, scope: props.chain.scope }
    : null,
)
/** The grouping of the view on the stage, and what it offers; the graph has none. */
const barGrouping = computed<ViewGrouping | null>(() =>
  stageView.value === 'graph' ? null : offered(stageView.value),
)
const barGroupings = computed(() => VIEW_GROUPINGS[stageView.value])
/** The order of the view on the stage; the graph is drawn by its links and has none. */
const bulkItems = computed(() => {
  const own = matchedItems.value.filter(
    (item) =>
      !item.other_space && item.planning_space_id === props.model.planning_space?.planning_space_id,
  )
  return orderedWork(own, sort.value, standingName, {
    locale: locale.value,
    space: props.model.work_items,
  })
})
const canBulk = computed(() =>
  Boolean(
    props.spaceRef &&
    props.writable &&
    !props.reading &&
    stageView.value !== 'graph' &&
    !props.chainPending,
  ),
)
watch(
  [
    () => props.viewPlace,
    () => props.project,
    () => props.view,
    () => props.chain?.root.work_item_id,
    canBulk,
  ],
  () => {
    bulkOpen.value = false
  },
)
const barSort = computed(() => (stageView.value === 'graph' ? null : sort.value))
/**
 * The space's projects where the list names each row's: a space of several with «All
 * projects» chosen, the rule a tile's project mark follows. Null elsewhere: one project is
 * every row's, and a chosen one is the scope's.
 */
const listProjects = computed(() => {
  const projects = props.model.planning_space?.projects ?? []
  return props.project === undefined && projects.length > 1 ? projects : null
})
/** The list's key, which makes it anew when its grouping turns or its projects come or go. */
const listKind = computed(
  () => `${listTree.value?.grouping ?? 'flat'}:${listProjects.value ? 'projects' : 'one'}`,
)
/**
 * What the view leaves out of the counts: the graph's parents, which the bar
 * says as a sentence, and the grouped board's goals, which it says as rows.
 */
const barExclusion = computed(() => census.exclusion.value)

/**
 * What the stage stands for: a read under way, or the views. The panel holds the stage for
 * the whole life of the workspace and draws the views in its slot, so the rule of a wait
 * is its to keep — a read that answered just after it said so keeps saying it long enough
 * to be read — and its status region stands before a switch of space starts a read again.
 *
 * A chain the route names is part of the same read: a view takes the stage once its space
 * is read and that chain is too. It used to say «Reading the chain…» in a line of its own
 * from the first frame, so a chain that answered in a tenth of a second flashed it.
 */
const READING = uiLoading()
const STAGED = uiReady(true)
const stageReading = computed(() => props.reading === true || props.chainPending === true)
const stageState = computed(() => (stageReading.value ? READING : STAGED))
const stagePanel = useTemplateRef<{ readonly waitHeld: boolean }>('stagePanel')
const stageReady = computed(() => !stageReading.value && !stagePanel.value?.waitHeld)

/** A mark pressed outside the views — the card beside them — reaches the same filter. */
const standingName = useStandingName()
const bar = useTemplateRef<InstanceType<typeof PlanningWorkspaceBar>>('bar')
const restored = computed(() => wasRestored(props.routeState))
const { field, retainedView, source, rememberFocus, returnToSource } = usePlanningReturn({
  read: () => ({
    place: props.viewPlace,
    project: props.project,
    state: savedState.value,
    filtered: filtered.value,
    view: props.view,
    field: {
      items: visibleItems.value,
      scope: scopeItems.value,
      filter: filter.value,
      filtered: filtered.value,
      grouping: boardGrouping.value,
      sort: sort.value,
      listKind: listKind.value,
      tree: listTree.value,
      projects: listProjects.value,
    },
  }),
  restore: restoreView,
  workspace: () => workspace.value,
  ready: () => stageReady.value,
  focusField: () => bar.value?.focusField(),
})
const fieldView = computed(
  () => retainedView.value ?? (stageReading.value ? null : stageView.value),
)
const returnLabel = computed(() => {
  const held = source.value
  if (!held) return ''
  return t(held.filtered ? 'graph.returnFilter' : 'graph.returnView', {
    view: t(`workItem.view.${held.view}`),
  })
})
const boardVisible = computed(() => matchedItems.value.length > boardMatches.value.length)
// The unfiltered disclosure counts only other spaces. Keep the total in the
// bar when some of those cards have local columns or a filter mixes in goals.
const barCounts = computed(() => {
  const total = counts.value
  return stageReady.value &&
    !filtered.value &&
    total.elsewhere &&
    total.elsewhere === boardMatches.value.length
    ? { ...total, elsewhere: 0 }
    : total
})
const boardMatchesTitle = computed(() =>
  t(filtered.value ? 'workItem.outsideMatches' : 'workItem.countsExclude.otherSpaces', {
    count: boardMatches.value.length,
  }),
)
const boardMatchesHost = computed(() =>
  filtered.value && (!boardVisible.value || boardMatches.value.length === 1) ? 'div' : VDisclosure,
)
const showBoard = computed(
  () => stageView.value === 'kanban' && stageReady.value && boardVisible.value,
)
const showList = computed(
  () => stageView.value === 'list' && stageReady.value && matchedItems.value.length > 0,
)
const boardView = useTemplateRef<InstanceType<typeof WorkItemBoard>>('boardView')
const revealFirst = () => boardView.value?.revealFirst()
const listView = useTemplateRef<InstanceType<typeof WorkItemList>>('listView')
function openFromView(reference: string) {
  visit.remember(reference)
  emit('open', reference)
}
const nothingMatches = useTemplateRef<InstanceType<typeof DataEmptyState>>('nothingMatches')
const visit = useListVisit({
  empty: () => nothingMatches.value?.$el as HTMLElement | undefined,
  matched: () => matchedItems.value,
  place: () => [props.viewPlace, props.project, props.view],
  sorted: () =>
    orderedWork(matchedItems.value, sort.value, standingName, {
      locale: locale.value,
      space: props.model.work_items,
    }).map((item) => item.reference),
  view: () => listView.value ?? boardView.value,
  workspace: () => workspace.value,
})
const bulkAvailable = computed(
  () => canBulk.value && matchedItems.value.some((item) => !item.other_space),
)
const emptyProject = computed(() => (props.project ? props.spaceRef : undefined))
const emptyTitle = computed(() =>
  t(props.project || props.chain ? 'workBrief.emptyScope' : 'workBrief.emptySpace'),
)
const filteredTitle = computed(() =>
  countedItems.value.length ? t('workItem.filter.empty') : emptyTitle.value,
)
const hiddenDescription = computed(() =>
  countedItems.value.length && !filter.value.closed
    ? t('workBrief.hidden', { count: countedItems.value.length })
    : undefined,
)
/** The filter reads numbers and titles alone; words it finds nothing by go on to the finder, which
    reads the texts of every project's tasks. */
const searched = computed(() => filter.value.text.trim())
const everywhere = computed(() => t('workItem.filter.everywhere.row', { text: searched.value }))
const scopeTarget = computed(() => bar.value?.scopeTarget ?? null)
defineExpose({
  scopeTarget,
  toggleFilter,
  visit,
  stageView,
})
</script>

<template>
  <main
    ref="workspace"
    class="workspace"
    :class="{ picking: boardPicking }"
    :aria-label="t('modules.planning')"
    @focusin="rememberFocus"
  >
    <PlanningWorkspaceBar
      ref="bar"
      :reveal-target="boardView?.revealTarget"
      :busy="stale"
      :bulk="bulkAvailable || boardPicking"
      :selecting="boardPicking"
      :reading="reading"
      :creating="creating"
      :categories="categories"
      :chain="chipChain"
      :counts="barCounts"
      :exclusion="barExclusion"
      :filter="filter"
      :filtered="filtered"
      :grouping="barGrouping"
      :groupings="barGroupings"
      :sort="barSort"
      :items="countedItems"
      :stored="filterStored"
      :restored="restored"
      :route-state="savedState"
      :return-label="returnLabel"
      :view-place="viewPlace"
      :filter-project="project"
      :view="view"
      :writable="writable"
      :access-pending="accessPending"
      @return="returnToSource"
      @reveal="revealFirst"
      @bulk="bulkOpen = !bulkOpen"
      @update:filter="setFilter"
      @create="emit('create')"
      @exit-chain="emit('exit-chain')"
      @find="(text) => emit('find', text)"
      @group="(value) => emit('group', value)"
      @sort="setSort"
      @state="restoreView"
      @view="(mode) => emit('view', mode)"
    />

    <PlanningKeyHelp
      :open="keyHelp"
      :writable="writable"
      :view="stageView"
      @close="keyHelp = false"
    />
    <PlanningChainFailure
      v-if="chainFailure"
      :failure="chainFailure"
      @dismiss="emit('exit-chain')"
      @retry="emit('retry-chain')"
    />
    <div
      class="workspace-stage"
      :inert="bar?.panelOpen"
      :class="{ 'with-board-matches': boardMatches.length }"
      :data-view="stageView"
    >
      <PlatformStatePanel
        ref="stagePanel"
        :state="stageState"
        compact
      >
        <DataEmptyState
          v-if="!matchedItems.length && filtered"
          ref="nothingMatches"
          tabindex="-1"
          :title="filteredTitle"
          :description="hiddenDescription"
        >
          <template
            v-if="searched"
            #action
          >
            <VButton @click="emit('find', searched)">{{ everywhere }}</VButton>
          </template>
        </DataEmptyState>
        <DataEmptyState
          v-else-if="!countedItems.length && !reading && !chainPending"
          :title="emptyTitle"
        >
          <template
            v-if="emptyProject || writable || chain"
            #action
          >
            <VButton
              v-if="chain"
              @click="emit('exit-chain')"
              >{{ t('graph.chainExit', { reference: chain.root.reference }) }}</VButton
            >
            <VButton
              v-else-if="emptyProject"
              @click="emit('open-space', emptyProject)"
              >{{ t('platform.scope.allProjects') }}</VButton
            >
            <VButton
              v-else
              @click="emit('create')"
              >{{ t('workItem.create') }}</VButton
            >
          </template>
        </DataEmptyState>
        <component
          :is="boardMatchesHost"
          v-if="boardMatches.length"
          :key="model.planning_space?.planning_space_id"
        >
          <template #summary>{{ boardMatchesTitle }}</template>
          <p
            v-if="filtered && !boardVisible"
            class="outside-only"
          >
            {{ t('workItem.onlyOutside') }}
          </p>
          <ul class="board-matches">
            <li
              v-for="item in boardMatches"
              :key="item.work_item_id"
            >
              <VButton
                class="board-match"
                size="compact"
                variant="ghost"
                :data-reference="item.reference"
                @click="emit('open', item.reference)"
              >
                <strong>{{ item.reference }}</strong>
                <span v-work-item-title="item.title" />
                <span v-if="item.other_space">{{
                  t('workItem.countsExclude.fromSpace', {
                    space: item.other_space.name,
                    state: standingName(item),
                  })
                }}</span>
              </VButton>
            </li>
          </ul>
        </component>
        <WorkItemGraph
          v-if="stageView === 'graph'"
          v-show="matchedItems.length > 0"
          :key="graphScopeKind"
          v-model:space-show-done="graphSpaceClosed"
          :camera-memory="cameraMemory[graphScopeKind]"
          :scope-kind="graphScopeKind"
          :space="model.planning_space?.planning_space_id ?? ''"
          :items="visibleItems"
          :space-items="model.work_items"
          :live="model.live_work"
          :selected-id="selectedId"
          :edges="graphEdges"
          :ends="graphEnds"
          :scope-root-id="chain?.root.work_item_id ?? null"
          :chain="graphChain"
          :filter="graphFilter"
          :branch="graphBranch"
          :focus-request="graphFocus"
          :show-closed="chainClosed"
          :open="true"
          :version="version"
          @exit-chain="emit('exit-chain')"
          @exit-branch="emit('exit-branch')"
          @open="(reference) => emit('open', reference)"
          @update:show-closed="(closed) => emit('chain-closed', closed)"
        />
      </PlatformStatePanel>
      <WorkItemBoard
        v-if="fieldView === 'kanban' && model.workflow"
        ref="boardView"
        :visible="showBoard"
        :selected-id="selectedId"
        :confirmed-moves="confirmedBoardMoves"
        :workflow="model.workflow"
        :items="field.items"
        :scope-items="field.scope"
        :space-items="model.work_items"
        :space-id="model.planning_space?.planning_space_id ?? ''"
        :links="model.links"
        :filter="field.filter"
        :filtered="field.filtered"
        :grouping="field.grouping"
        :projects="model.planning_space?.projects ?? null"
        :sort="field.sort"
        :live="model.live_work"
        :writable="writable && !boardPicking"
        @chain="(reference) => emit('show-chain', reference)"
        @filter="toggleFilter"
        @open="openFromView"
        @place="(move) => emit('place', move)"
      />
      <WorkItemList
        v-else-if="fieldView === 'list'"
        v-show="showList"
        ref="listView"
        :key="field.listKind"
        :inert="!showList"
        :items="field.items"
        :selected-id="selectedId"
        :links="model.links"
        :filter="field.filter"
        :tree="field.tree"
        :projects="field.projects"
        :space-items="model.work_items"
        :sort="field.sort"
        :goal-volumes="writable && showList"
        @filter="toggleFilter"
        @open="openFromView"
        @sort="setSort"
      />
    </div>
    <PlanningBulkEdit
      v-if="bulkOpen && canBulk && spaceRef"
      ref="bulkEdit"
      :items="bulkItems"
      :space="spaceRef"
      :board-filter="boardFilter"
      :matches="matchedItems.length"
      :panel-open="bar?.panelOpen"
      @changed="emit('fields-changed')"
      @close="closeBulk"
      @undo="undoBulk"
    />
    <PlanningBulkUndo
      v-if="writable && spaceRef"
      ref="bulkUndo"
      :key="spaceRef.space_key"
      :space="spaceRef"
      :quiet="bulkOpen"
      @changed="emit('fields-changed')"
      @close="bulkUndone"
    />
  </main>
</template>

<style scoped>
/* The stage owns the remaining height and each view scrolls inside it, so the
   header row never leaves and the page itself never scrolls sideways. */
.workspace {
  /* Align the leading edge and preserve the view width. */
  --space-workspace-leading: var(--size-page-inset);
  --space-workspace-trailing: calc(2 * var(--size-page-gutter) - var(--space-workspace-leading));

  position: relative;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--space-3);
  min-width: 0;
  min-height: 0;
  padding: var(--space-4) var(--space-workspace-trailing) var(--space-5)
    var(--space-workspace-leading);
  background: var(--color-canvas);
}

.workspace-stage {
  display: grid;
  flex: 1 1 auto;
  min-height: 0;

  &.with-board-matches {
    grid-template-rows: auto minmax(0, 1fr);
    gap: var(--space-2);
  }
}

/* In a short pane a wrapped filter and the actions can leave only the column
   heading. Reserve a tile and let the pane reach the remaining controls. */
.workspace.picking {
  overflow-y: auto;

  .workspace-stage {
    min-block-size: min(60dvh, 8.5rem);
    contain: size;
  }
}

.outside-only {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-line);
}

.board-matches {
  display: grid;
  max-block-size: min(30vh, 12rem);
  padding: 0;
  margin: 0;
  overflow: auto;
  list-style: none;
}

.board-match {
  max-inline-size: 100%;
  text-align: start;
  overflow-wrap: anywhere;
  white-space: normal;
}

/* The space being read says so where its work will start, not in the middle of the stage,
   for as long as the panel holds its wait. */
.workspace-stage:has(> .platform-state-panel) {
  align-items: start;
}

@container workspace (width <= 624px) {
  .workspace {
    padding-inline-end: var(--size-page-inset);

    &.picking {
      gap: var(--space-2);
      padding-block: var(--space-2);
    }
  }
}

/* Two fixed headings can leave a grouped board with less than one line of
   work. Keep room for the title and the open label, and let the pane scroll
   when even the compact tools have to wrap. */
@media (height <= 560px) {
  .workspace:has(> .workspace-stage[data-view='kanban']) {
    gap: var(--space-2);
    min-height: auto;
    padding-block: var(--space-2);
  }

  .workspace-stage[data-view='kanban'] {
    min-block-size: min(75dvh, 14rem);
    contain: size;
  }
}

@media (height <= 480px) {
  .workspace {
    min-height: auto;
  }

  /* The tools can wrap with the window or the selected facets. Reserve room
     for the view independently of that wrapping and its rows' intrinsic size. */
  .workspace-stage {
    min-block-size: min(65dvh, 10rem);
    contain: size;

    /* The graph sizes its drawing against its own scrollport. Give that port
       the room left by the toolbars before the shell itself needs to scroll. */
    &[data-view='graph'] {
      min-block-size: min(50dvh, calc(var(--size-control-target) * 2));
    }
  }
}
</style>
