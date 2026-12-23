<script setup lang="ts">
import { computed, ref, watch } from 'vue'

import type { SurfaceRefresh } from '@/app/composables/usePlatformLiveFeed.ts'
import {
  analyticsView,
  decisionsView,
  reportModule,
  requestsView,
  settingsView,
  volumesView,
} from '@/app/moduleViews.ts'

import PlanningCardOverlay from '@/pages/planning/PlanningCardOverlay.vue'
import PlanningModuleSurface from '@/pages/planning/PlanningModuleSurface.vue'

import ModuleFrame from '@/widgets/module-frame/components/ModuleFrame.vue'
import { provideUsageReach } from '@/widgets/work-item-inspector/utils/useWorkItemUsage.ts'

import type { Decision } from '@/shared/api/decisionsApi.ts'
import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import type { PlatformContextReady } from '@/shared/api/platformApiTypes.ts'
import type { EntityRef } from '@/shared/api/platformEntityRef.ts'
import type { ModuleId } from '@/shared/api/platformModuleContract.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { inPrimaryStore, sameSpace } from '@/shared/api/platformPlanningRefs.ts'
import type { OperatingScope, PlatformRoute } from '@/shared/api/platformRoute.ts'
import { uiLoading, uiUnavailable } from '@/shared/api/platformUiState.ts'
import { historyEventRoute } from '@/shared/api/turnResultApi.ts'
import type { NoticeKind } from '@/shared/lib/notice.ts'
import { referenceSpaceKey } from '@/shared/lib/referenceLinks.ts'
import { projectName, spaceName, useSpaceNames } from '@/shared/lib/spaceNames.ts'
import { provideOverlayScope } from '@/shared/ui/overlayScope.ts'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'

const props = defineProps<{
  activeModule: ModuleId
  context: PlatformContextReady | null
  locale: string
  moduleTitle: string
  primaryWriteScopeId: string | null
  /** An address asked the card on show to go to its waiting question. */
  questionAsked: boolean | string
  route: PlatformRoute
  scope: OperatingScope
  /** The active manifest's bound on the route state a module writes. */
  stateBytes: number
  activeTab?: string
  contextLoading?: boolean
  dialogsSuspended?: boolean
  /** Only the card visible beside this particular board, including its project scope. */
  openCard?: string
  suspended?: boolean
}>()
const emit = defineEmits<{
  'connection': [state: 'connecting' | 'live' | 'reconnecting' | null]
  'entity': [entity?: EntityRef]
  'find': [text: string]
  /** A place in another module, such as a chain on the board's graph from a card over a page. */
  'go': [route: PlatformRoute]
  'locale': [value: string]
  'notice': [message: string, kind?: NoticeKind]
  'open-space': [space: PlanningSpaceRef]
  'question-taken': []
  /** «Needs my answer», asked for by a page: narrowed to the page's scope, or not at all. */
  'requests': [scope: QuestionScope | null]
  /** A task's card, asked for by a question on it, with the condition to stand at. */
  'select': [target: PlanningTarget & { step?: string }]
  'state': [state: Record<string, string | number | boolean>, mode?: 'push' | 'replace']
}>()
/**
 * Analytics reads the primary store, so each task it names is that store's: its usage is read
 * where its card's would be, by the card's own test of a store.
 */
provideUsageReach(() =>
  inPrimaryStore(props.primaryWriteScopeId, props.context?.primary.data_scope_id),
)
const suspendedDialog = provideOverlayScope(() =>
  Boolean(props.suspended || props.dialogsSuspended),
)
const RequestsView = requestsView.component
const SettingsView = settingsView.component
const AnalyticsView = analyticsView.component
const DecisionsView = decisionsView.component
const VolumesView = volumesView.component
const planningSurface = ref<InstanceType<typeof PlanningModuleSurface> | null>(null)
const cardOverlay = ref<InstanceType<typeof PlanningCardOverlay> | null>(null)
const analyticsSurface = ref<InstanceType<typeof AnalyticsView> | null>(null)
const decisionsSurface = ref<InstanceType<typeof DecisionsView> | null>(null)
const volumesSurface = ref<InstanceType<typeof VolumesView> | null>(null)
const settingsSurface = ref<InstanceType<typeof SettingsView> | null>(null)
/** A report with no bar, since it cannot be read for this space, keeps the way to another. */
const restrictedScope = ref<HTMLElement | null>(null)
async function refresh(): Promise<SurfaceRefresh> {
  if (planningSurface.value) {
    await planningSurface.value.refresh()
    return 'view'
  }
  const analytics = analyticsSurface.value
  const refreshed = await (analytics ?? decisionsSurface.value ?? volumesSurface.value)?.refresh()
  // Settings has separate read and write lifetimes on each tab. Leave its editor mounted.
  if (refreshed === false) return 'failed'
  if (!refreshed) return 'context'
  return analytics ? 'analytics' : 'view'
}
function stateValue(key: string, fallback = '') {
  return String(props.route.state?.[key] ?? fallback)
}
/** The project a scope narrowed to one reads alone; null in a whole space and at the top. */
const scopeProject = computed(() =>
  props.scope.kind === 'space' ? (props.scope.project_ref?.project_id ?? null) : null,
)
/** The space a scope names, which Settings shows its own values of; null at the top. */
const scopeSpace = computed(() => (props.scope.kind === 'space' ? props.scope.space_ref : null))
/** The key of that space, which Agent decisions and Analytics read by; null at the top. */
const scopeSpaceKey = computed(() => scopeSpace.value?.space_key ?? null)
const report = computed(() => reportModule(props.activeModule))
/**
 * Check the full address before mounting a report for one space. Volumes alone
 * can include attached stores in its global counts, never as individual spaces.
 */
const reportRestriction = computed(() => {
  const { context } = props
  if (!context?.primary.data_scope_id)
    return props.contextLoading ? uiLoading() : uiUnavailable('platform.scope.reportSourceMissing')
  const space = scopeSpace.value
  if (!space) return null
  if (!context.spaces.some((entry) => sameSpace(entry, space)))
    return uiUnavailable('platform.scope.reportSpaceMissing')
  if (space.data_scope_id === context.primary.data_scope_id) return null
  return uiUnavailable(
    report.value === 'volumes' ? 'platform.scope.volumesAttached' : 'platform.scope.primaryReport',
  )
})
const spaceNames = useSpaceNames()
/** That project's name as the scope choice names it, or its id where the space does not offer it. */
const scopeProjectTitle = computed(() =>
  scopeSpace.value && scopeProject.value
    ? projectName(spaceNames.value, scopeSpace.value, scopeProject.value)
    : null,
)
/** That space's name as the app lists it, or its key where the list does not hold it. */
const scopeSpaceTitle = computed(() =>
  scopeSpace.value ? spaceName(spaceNames.value, scopeSpace.value) : null,
)
/** The work item whose card is on show, for as long as its module is. */
const openCardId = computed(
  () => planningSurface.value?.selectedId ?? cardOverlay.value?.selectedId ?? null,
)
// A detail dialog teleports to the shell. Keep its selection while its tab
// is hidden, without letting it cover a different task or workspace.
const cardOver = computed(() => props.suspended || props.route.entity?.kind === 'work-item')
/** Agent decisions come from the primary store, independent of the report's selected scope. */
function decisionEventRoute(decision: Decision): PlatformRoute | null {
  const data_scope_id = props.context?.primary.data_scope_id
  const { item } = decision
  if (reportRestriction.value || !data_scope_id || item.space !== referenceSpaceKey(item.reference))
    return null
  const event = historyEventRoute(
    {
      reference: item.reference,
      space_ref: { data_scope_id, space_key: item.space },
      writable: true,
    },
    decision.event_id,
  )
  return { ...props.route, entity: event.entity, state: { ...props.route.state, ...event.state } }
}
const createPlace = computed(() =>
  planningSurface.value?.writable
    ? [scopeSpaceTitle.value, scopeProjectTitle.value].filter(Boolean).join(' · ')
    : '',
)
// A card can ask its backing board for this form alone. The next tab
// must not inherit the request, even when both cards share their board.
const composerRequested = ref(false)
watch(
  () => props.activeTab,
  () => {
    composerRequested.value = false
  },
)
const composerSuspended = computed(() =>
  Boolean(props.suspended || (props.dialogsSuspended && !composerRequested.value)),
)
function openComposer() {
  if (!planningSurface.value?.openComposer()) return false
  composerRequested.value = true
  return true
}
function forCard(reference: string, show: () => void) {
  const board = planningSurface.value?.forCard(reference)
  return board ? { ...board, show } : null
}
/** Where the module on show keeps the choice of its space. */
const scopeTarget = computed(
  () =>
    [planningSurface, analyticsSurface, decisionsSurface, volumesSurface, settingsSurface]
      .map(({ value }) => value?.scopeTarget)
      .find(Boolean) ?? restrictedScope.value,
)
defineExpose({
  keyView: computed(() => planningSurface.value?.keyView),
  suspendedDialog,
  scopeTarget,
  forCard,
  createPlace,
  openCardId,
  openComposer,
  refresh,
})
</script>
<template>
  <PlanningModuleSurface
    v-if="activeModule === 'planning'"
    ref="planningSurface"
    :open-card="openCard"
    :composer-suspended="composerSuspended"
    :suspended="suspended"
    :scope="scope"
    :route="route"
    :context="context"
    :context-loading="contextLoading"
    :primary-write-scope-id="primaryWriteScopeId"
    :question-asked="questionAsked"
    :state-bytes="stateBytes"
    @question-taken="emit('question-taken')"
    @connection="(state) => emit('connection', state)"
    @entity="(entity) => emit('entity', entity)"
    @find="(text) => emit('find', text)"
    @go="(next) => emit('go', next)"
    @state="(state) => emit('state', state)"
    @notice="(message, kind) => emit('notice', message, kind)"
    @open-space="(space) => emit('open-space', space)"
    @requests="(asked) => emit('requests', asked)"
  />

  <ModuleFrame
    v-else-if="activeModule === 'requests'"
    module="requests"
    :label="moduleTitle"
  >
    <RequestsView
      :primary-scope-id="context?.primary.data_scope_id"
      @open="(next) => emit('go', next)"
      @select="(target) => emit('select', target)"
    />
  </ModuleFrame>

  <ModuleFrame
    v-else-if="report"
    :key="context?.primary.data_scope_id"
    class="report-frame"
    :module="report"
    :label="moduleTitle"
  >
    <div
      v-if="reportRestriction"
      class="report-restriction"
    >
      <div ref="restrictedScope" />
      <PlatformStatePanel
        :state="reportRestriction"
        :retryable="false"
      />
    </div>
    <AnalyticsView
      v-else-if="activeModule === 'analytics'"
      ref="analyticsSurface"
      :route-scope="scope"
      :route-state="route.state"
      :space="scopeSpaceKey"
      :project-id="scopeProject"
      :project-title="scopeProjectTitle"
      :state-bytes="stateBytes"
      :suspended="suspended"
      :space-title="scopeSpaceTitle"
      :covered="cardOver"
      @state="(state, mode) => emit('state', state, mode)"
    />
    <DecisionsView
      v-else-if="activeModule === 'decisions'"
      ref="decisionsSurface"
      :event-route="decisionEventRoute"
      :route-state="route.state"
      :space="scopeSpaceKey"
      :project-id="scopeProject"
      @go="(next) => emit('go', next)"
      @state="(state) => emit('state', state)"
    />
    <VolumesView
      v-else
      ref="volumesSurface"
      :route-state="route.state"
      :scope="scope"
      @go="(next) => emit('go', next)"
      @requests="(asked) => emit('requests', asked)"
      @state="(state) => emit('state', state)"
    />
  </ModuleFrame>

  <ModuleFrame
    v-else-if="activeModule === 'settings'"
    module="settings"
    :label="moduleTitle"
  >
    <SettingsView
      ref="settingsSurface"
      :locale="locale"
      :section="stateValue('section', 'general')"
      :query="stateValue('query')"
      :space="scopeSpace"
      :primary-write-scope-id="primaryWriteScopeId"
      @locale="(value) => emit('locale', value)"
      @state="(state, mode) => emit('state', state, mode)"
    />
  </ModuleFrame>

  <!-- A card another module's address names stands over that module's page, which stays. -->
  <PlanningCardOverlay
    v-if="activeModule !== 'planning'"
    ref="cardOverlay"
    :suspended="suspended"
    :context="context"
    :entity="route.entity"
    :history-selection="route.state?.history_event"
    :primary-write-scope-id="primaryWriteScopeId"
    :question-asked="questionAsked"
    :scope="scope"
    @entity="(entity) => emit('entity', entity)"
    @go="(next) => emit('go', next)"
    @notice="(message) => emit('notice', message)"
    @question-taken="emit('question-taken')"
  />
</template>

<style scoped>
.report-frame {
  overflow: visible;
}

.report-restriction {
  display: grid;
  gap: var(--space-4);
  justify-items: start;
  padding: var(--space-4) var(--size-page-gutter) var(--space-4) var(--size-page-inset);
}
</style>
