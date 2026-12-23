<script setup lang="ts">
import { computed, nextTick, ref, shallowReactive, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import AppBuildNotice from '@/app/components/AppBuildNotice.vue'
import AppContextBar from '@/app/components/AppContextBar.vue'
import AppDocumentPage from '@/app/components/AppDocumentPage.vue'
import AppModuleStage from '@/app/components/AppModuleStage.vue'
import AppNotice from '@/app/components/AppNotice.vue'
import AppRouteRecovery from '@/app/components/AppRouteRecovery.vue'
import AppTranscriptReader from '@/app/components/AppTranscriptReader.vue'
import AppWorkspace from '@/app/components/AppWorkspace.vue'
import AppWorkspaceConversation from '@/app/components/AppWorkspaceConversation.vue'
import TranscriptLinkView from '@/app/components/TranscriptLinkView.vue'
import { conversationWindowTitle, useWindowTitle } from '@/app/composables/requestWindowTitle.ts'
import { useAlertPresence } from '@/app/composables/useAlertPresence.ts'
import { useAppDocuments } from '@/app/composables/useAppDocuments.ts'
import { useAppReferenceLinks } from '@/app/composables/useAppReferenceLinks.ts'
import { useDocumentOpening } from '@/app/composables/useDocumentOpening.ts'
import { useGlobalWorkActions } from '@/app/composables/useGlobalWorkActions.ts'
import { useLiveWorkFeed } from '@/app/composables/useLiveWorkFeed.ts'
import { useLiveWorkNav } from '@/app/composables/useLiveWorkNav.ts'
import { useLocaleChoice } from '@/app/composables/useLocaleChoice.ts'
import { cardInPlace, useModuleRouteAuthority } from '@/app/composables/useModuleRouteAuthority.ts'
import { usePlatformEntryRestore } from '@/app/composables/usePlatformEntryRestore.ts'
import { usePlatformLiveFeed } from '@/app/composables/usePlatformLiveFeed.ts'
import { DEFAULT_ROUTE, usePlatformNavigation } from '@/app/composables/usePlatformNavigation.ts'
import { usePlatformReadModels } from '@/app/composables/usePlatformReadModels.ts'
import { useRequestsSection } from '@/app/composables/useRequestsSection.ts'
import { useSessionOpening } from '@/app/composables/useSessionOpening.ts'
import { useShellKeys } from '@/app/composables/useShellKeys.ts'
import { useShellNotice } from '@/app/composables/useShellNotice.ts'
import { useShellSpaceWindow } from '@/app/composables/useShellSpaceWindow.ts'
import { provideTranscriptShell } from '@/app/composables/useTranscriptLinks.ts'
import { useWorkspaceEscape } from '@/app/composables/useWorkspaceEscape.ts'
import { useWorkspaceHistory } from '@/app/composables/useWorkspaceHistory.ts'
import { useWorkspaceTabs } from '@/app/composables/useWorkspaceTabs.ts'
import { minimumSize } from '@/app/composables/workspaceGeometry.ts'
import {
  hidesProjects,
  hidesScopes,
  isBoard,
  prefetchModule,
  primaryReport,
  readsBeside,
  reportModule,
} from '@/app/moduleViews.ts'

import PlanningCardOverlay from '@/pages/planning/PlanningCardOverlay.vue'
import PlanningKeyHelp from '@/pages/planning/PlanningKeyHelp.vue'

import AppNav from '@/widgets/app-nav/components/AppNav.vue'
import DocumentDrawer from '@/widgets/document-viewer/components/DocumentDrawer.vue'

import GlobalWorkFinder from '@/features/global-find/GlobalWorkFinder.vue'
import { REQUESTS_MODULE } from '@/features/input-requests/utils/requestsAddress.ts'
import OpenPanelHost from '@/features/session-open/OpenPanelHost.vue'
import SessionContext from '@/features/session-open/SessionContext.vue'
import { provideSessionOpening } from '@/features/session-open/sessionOpening.ts'
import SpaceWindow from '@/features/space-window/SpaceWindow.vue'
import WorkItemLinkPanel from '@/features/work-item-link/WorkItemLinkPanel.vue'

import type { PlanningConnectionState } from '@/shared/api/planningApi.ts'
import type { EntityRef } from '@/shared/api/platformEntityRef.ts'
import type { ModuleId, ModuleManifest } from '@/shared/api/platformModuleContract.ts'
import { inPrimaryStore } from '@/shared/api/platformPlanningRefs.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { failureMessage } from '@/shared/api/typedFailure.ts'
import type { TypedFailure } from '@/shared/api/typedFailure.ts'
import { stateForEntity } from '@/shared/lib/routeState.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import type { TranscriptSelection } from '@/shared/lib/sessionReading.ts'
import { provideTranscriptOpening } from '@/shared/lib/sessionReading.ts'
import { cardNaming } from '@/shared/lib/shownCardTitle.ts'
import { provideSpaceNames } from '@/shared/lib/spaceNames.ts'
import { overlayTop } from '@/shared/ui/overlayStack.ts'
import ReferencePreview from '@/shared/ui/ReferencePreview.vue'
import TooltipHost from '@/shared/ui/TooltipHost.vue'

const { t, te, locale } = useI18n()
const { act: actOnNotice, current: currentNotice, dismiss: dismissNotice, say } = useShellNotice()

function localizedFailure(failure: TypedFailure): string {
  const message = failureMessage(failure)
  return t(message.key, message.params ?? {})
}

const {
  activeModule,
  alignWorkspace,
  cardQuestionAsked,
  cardQuestionTaken,
  documentPage,
  entryRestorePending,
  goHome,
  moveRoute,
  inScope,
  openLinkedCard,
  repeatRoute,
  operatingScope,
  pendingSession,
  questionsAsked,
  route,
  routeBlocked,
  routeFailure,
  routeUnavailable: parsedRouteUnavailable,
  switchModule,
  switchScope,
  updateModuleState,
  workItemLink,
  writeRoute,
} = usePlatformNavigation(
  () => t('platform.route.notFound'),
  (part) =>
    say(
      t(part === 'state' ? 'platform.route.stateDropped' : 'platform.route.queryDropped'),
      'done',
    ),
)

// The destination an address names starts downloading before the module list settles.
watch(activeModule, prefetchModule, { immediate: true })

// A task opened from the finder, the questions or a text: see the composable.
const { finderOpen, finderText, findText, openTarget } = useGlobalWorkActions(
  writeRoute,
  cardQuestionAsked,
  {
    inPlace: (target) =>
      cardInPlace(
        activeManifest.value,
        { ...route.value, state: stateForEntity(route.value) },
        target,
      ),
    canFind: () => documentPage.value === null,
  },
)
const mainContent = ref<HTMLElement | null>(null)
const focusMainContent = () => placeFocus(mainContent.value)

const contextReady = computed(() =>
  contextState.value.status === 'ready' || contextState.value.status === 'degraded'
    ? contextState.value.payload
    : null,
)
// Every surface that names a space reads the same list the finder does.
provideSpaceNames(computed(() => contextReady.value?.spaces ?? []))
type ModuleView = InstanceType<typeof AppModuleStage>
const moduleViews = shallowReactive(new Map<string, ModuleView>())
const connections = shallowReactive(new Map<string, PlanningConnectionState | null>())
function registerModule(key: string, view: ModuleView | null) {
  if (view) moduleViews.set(key, view)
  else {
    moduleViews.delete(key)
    connections.delete(key)
  }
}
const { contextState, loadContext } = usePlatformReadModels()

const {
  modules,
  moduleRegistrations,
  modulesAuthoritative,
  modulesSettled,
  modulesFailure,
  connectionState,
  refreshing,
  refreshAll,
} = usePlatformLiveFeed({
  say,
  loadContext,
  refreshSurface: async () => {
    await nextTick()
    if (!['empty', 'ready'].includes(contextState.value.status))
      throw new Error('Context refresh failed')
    return (await moduleStage.value?.refresh()) ?? 'context'
  },
  text: {
    failure: localizedFailure,
    refreshed: (scope) => t(`refresh.done.${scope}`),
    surfaceFailed: () => t('refresh.surfaceFailed'),
  },
})

const {
  activeManifest,
  moduleTitle,
  routeFailure: liveRouteFailure,
  routeUnavailable,
} = useModuleRouteAuthority({
  modules,
  modulesAuthoritative,
  modulesSettled,
  parsedUnavailable: parsedRouteUnavailable,
  registrations: moduleRegistrations,
  route,
  te,
  translate: t,
})
const routeRecoveryFailure = computed(
  () => routeFailure.value || (modulesAuthoritative.value ? '' : modulesFailure.value),
)
const workspacePending = computed(() => entryRestorePending.value || !modulesSettled.value)
const workspaceReady = computed(() =>
  Boolean(
    documentPage.value === null &&
    !workspacePending.value &&
    workItemLink.value === null &&
    !routeRecoveryFailure.value &&
    !routeUnavailable.value &&
    modulesAuthoritative.value &&
    activeManifest.value,
  ),
)
function moduleName(owner: ModuleManifest, board = false) {
  if (board) return t('modules.planning')
  return te(owner.title_key) ? t(owner.title_key) : owner.module_id
}
const {
  active,
  activeGroup,
  activeSession,
  addressedItem,
  selectedSpace,
  card,
  close,
  compact,
  current,
  entries,
  groupAction,
  keepFocusedTab,
  layout,
  followReader,
  nameConversation,
  navigateLink,
  openCard,
  openConversation,
  openTranscript,
  openFromWorkspace,
  openLink,
  registerCard,
  remove,
  reorder,
  rescope,
  resume,
  select,
  tabs,
  turnCard,
  visibleKeys,
  updateState,
} = useWorkspaceTabs({
  spaces: () => contextReady.value?.spaces ?? [],
  route,
  manifest: activeManifest,
  ready: workspaceReady,
  manifests: () => modules.value,
  history: useWorkspaceHistory(repeatRoute),
  moduleDirty: (address) => requests.dirty(address),
  moduleHoldsDialog: (key) => moduleViews.get(key)?.suspendedDialog ?? false,
  write: writeRoute,
  translate: moduleName,
})
const requests = useRequestsSection({
  active,
  read: () => documentPage.value === null,
  ready: workspaceReady,
  resume,
  select,
  tabs: entries,
  updateState,
  visible: visibleKeys,
  write: writeRoute,
})
// Asked for by the desktop app, whose window may have the finder open.
watch(questionsAsked, () => {
  finderOpen.value = false
  openRequests()
})
const { count: pendingRequestCount, followed: fromQuestions, open: openRequests } = requests
const workspaceMinimum = computed(() => minimumSize(layout.value).width)
const pairedWorkspace = computed(() => workspaceReady.value && layout.value.kind === 'split')
const ownerKey = (key: string) => tabs.value.find((row) => row.key === key)?.boardKey ?? key
const moduleStage = computed(() => moduleViews.get(ownerKey(active.value)))
const keyView = computed(() =>
  workspaceReady.value && current.value?.kind === 'module' ? moduleStage.value?.keyView : undefined,
)
const shellKeys = useShellKeys({ compact, current, layout, ready: workspaceReady, tabs })
const inlineTarget = (key: string) => moduleViews.get(key)?.scopeTarget
const boardFor = (key: string | undefined, reference: string) =>
  key ? (moduleViews.get(key)?.forCard(reference, () => select(key)) ?? null) : undefined
function boardVisible(key: string) {
  return workspaceReady.value && visibleKeys.value.some((shown) => ownerKey(shown) === key)
}
const openCardId = computed(() => card.value?.selectedId ?? moduleStage.value?.openCardId ?? null)
useAlertPresence(
  () => openCardId.value,
  () => requests.shown.value,
)
const planningConnection = computed(
  () =>
    connections.get(ownerKey(active.value)) ??
    visibleKeys.value.map((key) => connections.get(ownerKey(key))).find(Boolean) ??
    null,
)
const selectedLivePlace = computed(() =>
  current.value?.kind === 'module' || current.value?.kind === 'card' ? liveShown.value : null,
)
const connected = (key: string, state: PlanningConnectionState | null) =>
  connections.set(key, state)
const askedFor = (key: string) => active.value === key && cardQuestionAsked.value
useWorkspaceEscape(current, close)
function followCard(key: string, address: PlatformRoute, entity?: EntityRef) {
  if (entity) openEntity(address, entity, key)
  else remove(key)
}
function navigateModule(module_id: ModuleId) {
  if (module_id === 'planning') goHome()
  else if (module_id === REQUESTS_MODULE) openRequests()
  else resume({ module_id, scope: operatingScope.value })
}
const openFromRail = (next: PlatformRoute) =>
  next.entity ? writeRoute(next) : resume(next, resumeScope)
function readSession(target: TranscriptTarget, title: string, space: string) {
  if (target.client === 'other') void openSession(target.session_id)
  else openConversation(target, title, space)
}
// A space's stream carries the live-work frame, so the shell opens its own only without one,
// and at the start until the space's stream has delivered: see the composable. Which spaces
// there are is known once the context has been read.
const { connection: liveConnection, turn } = useLiveWorkFeed({
  shell: () => documentPage.value === null,
  known: () =>
    modulesSettled.value && !entryRestorePending.value && contextState.value.status !== 'loading',
  spaceStream: () =>
    planningConnection.value !== null &&
    workItemLink.value === null &&
    !routeRecoveryFailure.value &&
    !routeUnavailable.value &&
    Boolean(modulesAuthoritative.value && activeManifest.value),
})
const { current: liveShown, target: liveTarget } = useLiveWorkNav(route, contextReady)

const displayedConnection = computed(() => {
  if (activeModule.value === 'planning' && operatingScope.value.kind === 'space')
    return planningConnection.value ?? liveConnection.value ?? connectionState.value
  return liveConnection.value === 'reconnecting' ? 'reconnecting' : connectionState.value
})
// A missing address must not mark the default module as active.
const routeLost = computed(
  () => Boolean(routeFailure.value) || routeUnavailable.value?.reason === 'unknown-module',
)
// Wait for the remembered address before naming a restored module.
const currentModule = computed(() =>
  routeLost.value ||
  workItemLink.value !== null ||
  entryRestorePending.value ||
  current.value?.kind === 'conversation' ||
  current.value?.kind === 'link'
    ? null
    : activeModule.value,
)
const contextTitle = computed(() => {
  if (workItemLink.value !== null) return t('workItemLink.contextTitle')
  if (entryRestorePending.value) return ''
  return routeLost.value ? t('platform.route.lostTitle') : moduleTitle.value
})
// A late card close can overlap a new route. Only use an item in the new route's space.
const selectedItem = computed(() => (openCardId.value ? addressedItem.value : null))
useWindowTitle(pendingRequestCount, () => {
  if (documentPage.value !== null) return null
  const title = conversationWindowTitle(current.value, t('transcript.title')) ?? contextTitle.value
  return cardNaming(selectedItem.value) ?? title
})

const barScope = computed(() => (entryRestorePending.value ? null : operatingScope.value))
/**
 * The spaces the bar names a scope by, or null until the context and the module list have
 * been read once: the scope's name and the project choice beside it come from both.
 */
const barSpaces = computed(() =>
  contextState.value.status === 'loading' || !modulesSettled.value
    ? null
    : (contextReady.value?.spaces ?? []),
)
/** A route may name a missing task. Offer actions only once its card has resolved. */
const finderCard = computed(() => {
  const item = selectedItem.value
  return item
    ? { ...item, writable: inPrimaryStore(primaryWriteScopeId.value, item.space_ref.data_scope_id) }
    : null
})

function createFromFinder() {
  if (moduleStage.value?.openComposer()) finderOpen.value = false
}

function navigateFromFinder(module: ModuleId) {
  finderOpen.value = false
  navigateModule(module)
}

const contextBar = useTemplateRef<{ chooseSpace: () => void }>('contextBar')
/** An address that can only be left by choosing a space opens that choice in the bar. */
const chooseSpace = () => contextBar.value?.chooseSpace()
// A state the module's manifest does not admit is dropped, not shown as a
// blocked module: the address keeps the module and scope, and says so once.
watch(liveRouteFailure, (failure) => {
  if (!failure) return
  updateModuleState({})
  say(t('platform.route.stateDropped'), 'done')
})
// The main store while it is writable, and the space window: see the composable.
const { primaryWriteScopeId } = useShellSpaceWindow({
  contextReady,
  scope: operatingScope,
  loadContext,
  refresh: async () => {
    await moduleStage.value?.refresh()
  },
  switchScope,
})

const withEntity = (source: PlatformRoute, entity?: EntityRef): PlatformRoute => ({
  module_id: source.module_id,
  scope: source.scope,
  ...(entity ? { entity } : {}),
  state: stateForEntity(source),
})
function openEntity(source: PlatformRoute, entity?: EntityRef, origin?: string) {
  if (origin) openFromWorkspace(origin, withEntity(source, entity))
  else writeRoute(withEntity(source, entity))
}

const { openSession, sessionContext, sessionActor, detailsOnly, sessionTranscriptAllowed } =
  useSessionOpening({
    read: followTranscript,
    scope: () => operatingScope.value,
    writable: () => finderCard.value?.writable !== false,
    current: () => active.value,
    contextReady,
    moduleRegistrations,
    modulesSettled,
    pendingSession,
    refused: () => {
      say(localizedFailure({ code: 'request_failed', status: null, retryable: true }), 'refused')
    },
    writeRoute,
  })
const { documentView, openDocument } = useAppDocuments([
  activeModule,
  () => JSON.stringify(route.value.entity),
])
useDocumentOpening(say, (document) => {
  if (overlayTop() !== null || sessionContext.value || transcript.value || !workspaceReady.value)
    return openDocument(document)
  const from = window.document.activeElement?.closest<HTMLElement>('[data-reads-beside]')
  openLink({ kind: 'document', document }, from?.dataset.readsBeside)
  return true
})
const sessionPreview = provideSessionOpening(say)
function followTranscript(target: TranscriptSelection, source?: string) {
  if (!workspaceReady.value) return false
  requests.follow(() => openTranscript(target, overlayTop() === null ? source : undefined))
  return true
}
async function expandPreview(target: TranscriptTarget) {
  sessionContext.value = null
  await nextTick()
  followTranscript(target)
}
const transcript = provideTranscriptOpening(
  (actor, source, preview) =>
    void openSession(actor.session_id, { actor, source, mode: preview ? 'preview' : 'read' }),
  () => t('transcript.openTab'),
  turn,
  { follow: followTranscript, preview: sessionPreview },
)
provideTranscriptShell({
  context: contextReady,
  scope: operatingScope,
  primary: primaryWriteScopeId,
  source: sessionContext,
  notice: (message) => say(message, 'refused'),
  go: (next) => writeRoute(next),
})
const transcriptKey = computed(() => JSON.stringify(transcript.value))
useAppReferenceLinks({
  source: () => [
    route.value,
    // Local tabs keep the address, and focus can cross a split without changing tabs.
    active.value,
    activeGroup.value,
    sessionContext.value,
    transcript.value,
    documentView.place.value,
  ],
  spaces: () => contextReady.value?.spaces ?? [],
  primaryScope: () => contextReady.value?.primary.data_scope_id,
  openTarget: (target) => {
    sessionContext.value = null
    transcript.value = null
    openTarget(target, followReader)
  },
  openSession: (id) => void openSession(id),
  sessionPreview,
  say,
})
const selectLocale = useLocaleChoice()

const { resumeScope } = usePlatformEntryRestore({
  route,
  contextState,
  contextReady,
  modules,
  modulesSettled,
  entryRestorePending,
  blocked: routeBlocked,
  notifyFallback: (reason) => say(t(`workFilterRestore.${reason}`), 'done'),
  defaultRoute: DEFAULT_ROUTE,
  writeRoute: moveRoute,
})
</script>

<template>
  <a
    v-if="documentPage === null"
    class="skip-link"
    href="#main-content"
    @click.prevent="focusMainContent"
    >{{ t('accessibility.skipToContent') }}</a
  >
  <div
    v-if="documentPage === null"
    class="app-shell"
  >
    <AppNav
      :modules="modules"
      :active="currentModule"
      :paired="pairedWorkspace"
      :workspace-minimum="workspaceMinimum"
      :connection="displayedConnection"
      :refreshing="refreshing"
      :pending-request-count="pendingRequestCount"
      :active-session="activeSession"
      :current-space="selectedSpace"
      :live-shown="selectedLivePlace"
      :live-target="liveTarget"
      @open-session="readSession"
      @find="finderOpen = true"
      @go="openFromRail"
      @requests="openRequests()"
      @navigate="navigateModule"
      @prefetch="prefetchModule"
      @home="goHome"
      @refresh="refreshAll"
    >
      <template #help="{ open, rail, close: closeHelp }">
        <PlanningKeyHelp
          :open="open"
          :view="keyView"
          :shell="{ ...shellKeys, rail }"
          :writable="Boolean(moduleStage?.createPlace)"
          @close="closeHelp"
        />
      </template>
    </AppNav>

    <div class="app-main">
      <AppBuildNotice />
      <div
        id="main-content"
        ref="mainContent"
        class="workspace-main"
        tabindex="-1"
      >
        <!-- Inside the workspace box, where the bar of an open tab stands: outside, the box would
             start under this bar and jump up once the tab brings its own. -->
        <AppContextBar
          v-if="!workspaceReady"
          ref="contextBar"
          :class="{ 'awaiting-workspace': workspacePending }"
          :title="contextTitle"
          :scope="barScope"
          :hide-scopes="hidesScopes(route)"
          :hide-projects="hidesProjects(route)"
          :primary-only="primaryReport(route.module_id, contextReady)"
          :spaces="barSpaces"
          @scope="switchScope"
        />
        <div
          v-if="!workspaceReady"
          class="module-stage"
        >
          <WorkItemLinkPanel
            v-if="workItemLink !== null"
            :text="workItemLink"
            @find="finderOpen = true"
            @found="openLinkedCard"
            @go="writeRoute"
            @home="goHome"
          />
          <AppRouteRecovery
            v-else
            :pending="workspacePending"
            :failure="routeRecoveryFailure"
            :unavailable="routeUnavailable"
            @home="goHome"
            @choose="switchModule"
            @choose-space="chooseSpace"
          />
        </div>
        <AppWorkspace
          v-show="workspaceReady"
          :tabs="tabs"
          :active="active"
          :layout="layout"
          :active-group="activeGroup"
          :prepare-compact="(focused) => alignWorkspace(() => keepFocusedTab(focused()))"
          @select="select"
          @close="close"
          @group="groupAction"
          @reorder="reorder"
          @compact="compact = $event"
        >
          <template #default="{ tab, visible }">
            <template v-if="tab.asleep" />
            <template v-else-if="tab.kind === 'module'">
              <!-- The tab names a section, so nothing in it says the name again but its heading. -->
              <h1
                v-if="!isBoard(tab.route)"
                class="visually-hidden"
                data-section-name
              >
                {{ moduleName(tab.manifest) }}
              </h1>
              <AppContextBar
                v-if="inlineTarget(tab.key) && !hidesScopes(tab.route)"
                :title="moduleName(tab.manifest)"
                :scope="tab.route.scope"
                :inline-target="inlineTarget(tab.key)"
                :title-in-tab="compact"
                :suspended="!visible || !workspaceReady"
                :hide-projects="hidesProjects(tab.route)"
                :primary-only="primaryReport(tab.route.module_id, contextReady)"
                :spaces="barSpaces"
                @scope="
                  (scope) => rescope(inScope(tab.route.module_id, scope, tab.route), resumeScope)
                "
              />
              <div
                class="module-stage"
                :class="{ 'report-stage': reportModule(tab.route.module_id) }"
                :data-reads-beside="readsBeside(tab)"
              >
                <AppModuleStage
                  :ref="(view) => registerModule(tab.key, view as ModuleView | null)"
                  :active-module="tab.route.module_id"
                  :open-card="openCard(tab.key)"
                  :suspended="!boardVisible(tab.key)"
                  :dialogs-suspended="!visible || !workspaceReady"
                  :active-tab="active"
                  :question-asked="false"
                  :module-title="moduleName(tab.manifest)"
                  :scope="tab.route.scope"
                  :primary-write-scope-id="primaryWriteScopeId"
                  :context="contextReady"
                  :context-loading="!barSpaces"
                  :route="tab.route"
                  :state-bytes="tab.manifest.state_schema.max_bytes"
                  :locale="locale"
                  @connection="(state) => connected(tab.key, state)"
                  @entity="(entity) => openEntity(tab.route, entity, tab.key)"
                  @find="findText"
                  @go="(next) => writeRoute(next)"
                  @notice="(message, kind) => say(message, kind ?? 'refused')"
                  @open-space="
                    (space) =>
                      resume(
                        inScope('planning', { kind: 'space', space_ref: space }, tab.route),
                        resumeScope,
                      )
                  "
                  @requests="openRequests"
                  @select="(target) => openTarget(target)"
                  @state="(state, mode) => updateState(tab.key, state, mode)"
                  @locale="selectLocale"
                />
              </div>
            </template>
            <div
              v-else
              class="module-stage"
              :data-workspace-reader="tab.key"
              :data-workspace-card="tab.cardKey"
              :data-reads-beside="tab.cardKey"
              :data-workspace-link="tab.linkKey"
            >
              <PlanningCardOverlay
                v-if="tab.kind === 'card'"
                :ref="
                  (view) =>
                    registerCard(tab.key, view as InstanceType<typeof PlanningCardOverlay> | null)
                "
                :scope="tab.route.scope"
                :entity="tab.route.entity"
                :history-selection="tab.route.state?.history_event"
                :context="contextReady"
                :primary-write-scope-id="primaryWriteScopeId"
                :question-asked="askedFor(tab.key)"
                :board="boardFor(tab.boardKey, tab.reference)"
                :suspended="!visible || !workspaceReady"
                embedded
                retained
                @entity="(entity) => followCard(tab.key, tab.route, entity)"
                @go="(next) => writeRoute(next)"
                @notice="(message) => say(message, 'refused')"
                @question-taken="cardQuestionTaken"
                @turn="(entity) => turnCard(tab.key, entity && withEntity(tab.route, entity))"
              />
              <AppWorkspaceConversation
                v-else-if="tab.kind === 'conversation'"
                :active="visible && workspaceReady && !sessionContext && !transcript"
                :target="tab.target"
                :return-to-questions="fromQuestions(tab.key)"
                :openings="tab.openings"
                @named="(name) => nameConversation(tab.key, name)"
                @questions="requests.back"
                @details="
                  openSession(tab.target.session_id, { actor: tab.target, mode: 'details' })
                "
                @link="(link) => openLink(link, tab.key)"
              />
              <TranscriptLinkView
                v-else
                :link="tab.link"
                :openings="tab.openings"
                :primary="primaryWriteScopeId"
                :scope="tab.route.scope"
                :context="contextReady"
                @go="(next) => writeRoute(next)"
                @notice="(message) => say(message, 'refused')"
                @navigate="(link) => navigateLink(tab.key, link)"
                @close="close(tab.key)"
              />
            </div>
          </template>
        </AppWorkspace>
      </div>

      <AppTranscriptReader
        v-if="transcript"
        :key="transcriptKey"
        :active="!sessionContext"
        :target="transcript"
        @close="transcript = null"
      />
      <SessionContext
        v-if="sessionContext"
        :context="sessionContext"
        :reader="AppTranscriptReader"
        :actor="sessionActor"
        :details-only="detailsOnly"
        :can-follow="workspaceReady"
        :transcript-allowed="sessionTranscriptAllowed"
        @follow="expandPreview"
        @close="sessionContext = null"
      />
    </div>
  </div>
  <GlobalWorkFinder
    v-if="documentPage === null"
    :open="finderOpen"
    :text="finderText"
    :spaces="contextReady?.spaces ?? []"
    :modules="modules"
    :current="finderCard"
    :create-place="moduleStage?.createPlace ?? ''"
    @create="createFromFinder"
    @navigate="navigateFromFinder"
    @close="finderOpen = false"
    @select="openTarget"
  />
  <DocumentDrawer
    v-if="documentPage === null"
    :view="documentView"
  />
  <div
    v-else
    class="standalone-document"
  >
    <AppBuildNotice />
    <AppDocumentPage :address="documentPage" />
  </div>
  <!-- Beside the overlays rather than in the workspace, whose containment would hold it under
       them: a press inside a card or a dialog says what it did here. -->
  <AppNotice
    :notice="currentNotice"
    @act="actOnNotice"
    @dismiss="dismissNotice"
  />
  <SpaceWindow v-if="documentPage === null" />
  <OpenPanelHost />
  <ReferencePreview />
  <TooltipHost />
</template>

<style scoped>
.awaiting-workspace {
  margin-block-start: calc(var(--size-control-height) + 2 * var(--space-1));
}

.standalone-document {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

/* The common workspace frame owns the outside corner, including in a split.
   The ground of a particular card or reader can differ from the board's. */
.module-stage {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--color-canvas);
  overflow: hidden;
  container: workspace / inline-size;

  /* A forced palette clears the ground that parted the panel from the chrome, so its edge is
     drawn in the palette's ink. A border, because nothing laid out inside can cover it: an
     outline drawn inside lay under the board's own opaque, positioned ground and was lost. */
  @media (forced-colors: active) {
    border: 1px solid currentcolor;
  }
}

/* A narrow panel, a phone's or half of a pair, keeps less room before its content. */
@container main (width <= 586px) {
  .module-stage {
    --size-page-inset: var(--space-3);
    --space-page-start: var(--size-page-inset);
    --space-form-start: var(--size-page-inset);
    --space-reading-start: var(--size-page-inset);
  }
}

/* Short reports flow past their filters into their own workspace panel. */
.report-stage {
  overflow: visible;
}

/* Focus lands here when a press named no control to go back to. A ring around the whole
   workspace says nothing about where the reader is. */
.workspace-main {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  min-height: 0;

  &:focus-visible {
    outline: none;
  }
}
</style>
