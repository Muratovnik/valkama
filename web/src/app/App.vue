<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import AppBuildNotice from '@/app/components/AppBuildNotice.vue'
import AppContextBar from '@/app/components/AppContextBar.vue'
import AppDocumentPage from '@/app/components/AppDocumentPage.vue'
import AppModuleStage from '@/app/components/AppModuleStage.vue'
import AppNotice from '@/app/components/AppNotice.vue'
import AppRequestsHub from '@/app/components/AppRequestsHub.vue'
import AppRouteRecovery from '@/app/components/AppRouteRecovery.vue'
import AppTranscriptReader from '@/app/components/AppTranscriptReader.vue'
import { requestWindowTitle } from '@/app/composables/requestWindowTitle.ts'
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
import { useSessionOpening } from '@/app/composables/useSessionOpening.ts'
import { useShellNotice } from '@/app/composables/useShellNotice.ts'
import { useShellSpaceWindow } from '@/app/composables/useShellSpaceWindow.ts'
import { provideTranscriptShell } from '@/app/composables/useTranscriptLinks.ts'
import { prefetchModule } from '@/app/moduleViews.ts'

import AppNav from '@/widgets/app-nav/components/AppNav.vue'
import DocumentDrawer from '@/widgets/document-viewer/components/DocumentDrawer.vue'

import GlobalWorkFinder from '@/features/global-find/GlobalWorkFinder.vue'
import { provideOpenNotice } from '@/features/session-open/openNotice.ts'
import SessionContext from '@/features/session-open/SessionContext.vue'
import SpaceWindow from '@/features/space-window/SpaceWindow.vue'
import WorkItemLinkPanel from '@/features/work-item-link/WorkItemLinkPanel.vue'

import type { PlanningConnectionState } from '@/shared/api/planningApi.ts'
import type { EntityRef } from '@/shared/api/platformEntityRef.ts'
import type { ModuleId } from '@/shared/api/platformModuleContract.ts'
import { inPrimaryStore, resolvePlanningRouteSelection } from '@/shared/api/platformPlanningRefs.ts'
import { failureMessage } from '@/shared/api/typedFailure.ts'
import type { TypedFailure } from '@/shared/api/typedFailure.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { provideTranscriptOpening } from '@/shared/lib/sessionReading.ts'
import { provideSpaceNames } from '@/shared/lib/spaceNames.ts'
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
  cardQuestionAsked,
  cardQuestionTaken,
  documentPage,
  entryRestorePending,
  goHome,
  moveRoute,
  openSpace,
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
const {
  finderOpen,
  finderText,
  findText,
  requestsOpen,
  requestsScope,
  openRequests,
  pendingRequestCount,
  openRoute,
  openTarget,
} = useGlobalWorkActions(writeRoute, questionsAsked, cardQuestionAsked, (target) =>
  cardInPlace(activeManifest.value, { ...route.value, state: stateForEntity() }, target),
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
const moduleStage = ref<InstanceType<typeof AppModuleStage> | null>(null)
// The card by the id a sender of alerts knows it by: the route has only its reference.
useAlertPresence(
  () => moduleStage.value?.openCardId ?? null,
  () => requestsOpen.value,
)
/** The open space's stream; null while no space is open, and the shell's connection speaks. */
const planningConnection = ref<PlanningConnectionState | null>('connecting')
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
// A space's stream carries the live-work frame, so the shell opens its own only without one,
// and at the start until the space's stream has delivered: see the composable. Which spaces
// there are is known once the context has been read.
const { connection: liveConnection, turn } = useLiveWorkFeed({
  shell: () => documentPage.value === null,
  known: () =>
    modulesSettled.value && !entryRestorePending.value && contextState.value.status !== 'loading',
  spaceStream: () =>
    activeModule.value === 'planning' &&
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
/**
 * The address names no section at all. The shell then says so in the context bar
 * and marks no section current: the rail and the bar used to name «Work» over a
 * page that said nothing was there.
 */
const routeLost = computed(
  () => Boolean(routeFailure.value) || routeUnavailable.value?.reason === 'unknown-module',
)
/**
 * A clean entry stands on the default route only until the remembered one is read, so the
 * chrome names nothing of it: the rail and the bar said «Work» and «Global» and then the
 * place the app actually came back to.
 */
const currentModule = computed(() =>
  routeLost.value || workItemLink.value !== null || entryRestorePending.value
    ? null
    : activeModule.value,
)
const contextTitle = computed(() => {
  if (workItemLink.value !== null) return t('workItemLink.contextTitle')
  if (entryRestorePending.value) return ''
  return routeLost.value ? t('platform.route.lostTitle') : moduleTitle.value
})
// A late card close can overlap a new route. Only use an item in the new route's space.
const selectedItem = computed(() => {
  if (!moduleStage.value?.openCardId || route.value.module_id !== 'planning') return null
  const { entity, scope } = route.value
  const selection = resolvePlanningRouteSelection(
    entity,
    scope.kind === 'space' ? scope.space_ref : undefined,
  )
  return selection.status === 'ready' ? selection.work_item_ref : null
})
watch(
  () => {
    return documentPage.value === null
      ? requestWindowTitle(
          pendingRequestCount.value,
          selectedItem.value?.reference ?? contextTitle.value,
        )
      : null
  },
  (title) => {
    if (title !== null) document.title = title
  },
  { immediate: true },
)
const hideProjects = computed(() => activeModule.value === 'settings')
const hideScopes = computed(
  () => hideProjects.value && route.value.state?.section !== 'participation',
)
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
  switchModule(module)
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

/** Ordinary card navigation keeps the report filters and leaves an exact event address behind. */
function stateForEntity() {
  const state = route.value.state
  if (state?.history_event === undefined) return state
  const next = { ...state }
  delete next.history_event
  return next
}

function openEntity(entity?: EntityRef) {
  writeRoute({
    module_id: activeModule.value,
    scope: operatingScope.value,
    ...(entity ? { entity } : {}),
    state: stateForEntity(),
  })
}

const { openSession, sessionContext, sessionActor } = useSessionOpening({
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
  requestsOpen,
])
// What a path written in free text can do from here: see the composable.
useDocumentOpening(say, openDocument)
provideOpenNotice(say)
const transcript = provideTranscriptOpening(
  (actor) => void openSession(actor.session_id, false, actor),
  () => t('textLinks.openSession'),
  turn,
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
const sessionTranscriptAllowed = computed(() => {
  const primary = contextReady.value?.primary.data_scope_id
  if (!primary || finderCard.value?.writable === false) return false
  const scope = operatingScope.value
  if (scope.kind === 'space' && scope.space_ref.data_scope_id !== primary) return false
  const origin = sessionContext.value?.space_root?.resource_ref
  if (!origin) return true
  const selection = resolvePlanningRouteSelection(origin)
  return (
    selection.status === 'ready' &&
    !selection.work_item_ref &&
    selection.space_ref?.data_scope_id === primary
  )
})
// References written in free text, anywhere in the shell: see the composable.
useAppReferenceLinks({
  source: () => [
    route.value,
    sessionContext.value,
    transcript.value,
    requestsOpen.value,
    documentView.place.value,
  ],
  spaces: () => contextReady.value?.spaces ?? [],
  primaryScope: () => contextReady.value?.primary.data_scope_id,
  openTarget: (target) => {
    sessionContext.value = null
    transcript.value = null
    openTarget(target)
  },
  openSession: (id) => void openSession(id),
  say,
})
const selectLocale = useLocaleChoice()

usePlatformEntryRestore({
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
      :connection="displayedConnection"
      :refreshing="refreshing"
      :pending-request-count="pendingRequestCount"
      :live-shown="liveShown"
      :live-target="liveTarget"
      @find="finderOpen = true"
      @go="(next) => writeRoute(next)"
      @requests="openRequests()"
      @navigate="switchModule"
      @prefetch="prefetchModule"
      @home="goHome"
      @refresh="refreshAll"
    />

    <div class="app-main">
      <AppBuildNotice />
      <AppContextBar
        ref="contextBar"
        :title="contextTitle"
        :scope="barScope"
        :hide-scopes="hideScopes"
        :hide-projects="hideProjects"
        :spaces="barSpaces"
        @scope="switchScope"
      />

      <div
        id="main-content"
        ref="mainContent"
        class="module-stage"
        tabindex="-1"
      >
        <WorkItemLinkPanel
          v-if="workItemLink !== null"
          :text="workItemLink"
          @find="finderOpen = true"
          @found="(next) => writeRoute(next, 'replace')"
          @go="writeRoute"
          @home="goHome"
        />
        <AppRouteRecovery
          v-else-if="
            entryRestorePending || !modulesSettled || routeRecoveryFailure || routeUnavailable
          "
          :pending="entryRestorePending || !modulesSettled"
          :failure="routeRecoveryFailure"
          :unavailable="routeUnavailable"
          @home="goHome"
          @choose="switchModule"
          @choose-space="chooseSpace"
        />

        <AppModuleStage
          v-else-if="modulesAuthoritative && activeManifest"
          ref="moduleStage"
          :active-module="activeModule"
          :question-asked="cardQuestionAsked"
          :module-title="moduleTitle"
          :scope="operatingScope"
          :primary-write-scope-id="primaryWriteScopeId"
          :context="contextReady"
          :route="route"
          :state-bytes="activeManifest.state_schema.max_bytes"
          :locale="locale"
          @connection="(state) => (planningConnection = state)"
          @entity="openEntity"
          @find="findText"
          @go="(next) => writeRoute(next)"
          @notice="(message) => say(message, 'refused')"
          @open-space="openSpace"
          @question-taken="cardQuestionTaken"
          @requests="openRequests"
          @state="updateModuleState"
          @locale="selectLocale"
        />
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
        :transcript-allowed="sessionTranscriptAllowed"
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
  <AppRequestsHub
    v-if="documentPage === null"
    :open="requestsOpen"
    :scope="requestsScope"
    @all="requestsScope = null"
    @close="requestsOpen = false"
    @select="openTarget"
    @open="openRoute"
    @count="(count) => (pendingRequestCount = count)"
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
  <ReferencePreview />
  <TooltipHost />
</template>

<style scoped>
.standalone-document {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

/* The workspace, as a panel lying on the chrome. One outside corner — where
   the rail and the context bar hand over — is rounded, and the two edges that
   meet there carry the hairline. The other three sides run to the window, so
   the shape costs no working width. */
.module-stage {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--color-canvas);
  overflow: hidden;
  border-top-left-radius: var(--radius-shell);
  container: workspace / inline-size;

  /* A forced palette clears the ground that parted the panel from the chrome, so its edge is
     drawn in the palette's ink. A border, because nothing laid out inside can cover it: an
     outline drawn inside lay under the board's own opaque, positioned ground and was lost. */
  @media (forced-colors: active) {
    border: 1px solid currentcolor;
  }
}

/* Focus lands here when a press named no control to go back to. A ring around the whole
   workspace says nothing about where the reader is. */
.module-stage:focus-visible {
  outline: none;
}
</style>
