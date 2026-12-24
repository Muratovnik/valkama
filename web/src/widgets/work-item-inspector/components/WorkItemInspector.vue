<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import InspectorActionDialogs from '@/widgets/work-item-inspector/components/InspectorActionDialogs.vue'
import InspectorActivity from '@/widgets/work-item-inspector/components/InspectorActivity.vue'
import InspectorAgents from '@/widgets/work-item-inspector/components/InspectorAgents.vue'
import InspectorChain from '@/widgets/work-item-inspector/components/InspectorChain.vue'
import InspectorControls from '@/widgets/work-item-inspector/components/InspectorControls.vue'
import InspectorExecution from '@/widgets/work-item-inspector/components/InspectorExecution.vue'
import InspectorExecutorQuestions from '@/widgets/work-item-inspector/components/InspectorExecutorQuestions.vue'
import InspectorFacts from '@/widgets/work-item-inspector/components/InspectorFacts.vue'
import InspectorGoalAnswer from '@/widgets/work-item-inspector/components/InspectorGoalAnswer.vue'
import InspectorIdentity from '@/widgets/work-item-inspector/components/InspectorIdentity.vue'
import InspectorMemory from '@/widgets/work-item-inspector/components/InspectorMemory.vue'
import InspectorNeighbours from '@/widgets/work-item-inspector/components/InspectorNeighbours.vue'
import InspectorNotices from '@/widgets/work-item-inspector/components/InspectorNotices.vue'
import InspectorOverview from '@/widgets/work-item-inspector/components/InspectorOverview.vue'
import InspectorPlace from '@/widgets/work-item-inspector/components/InspectorPlace.vue'
import InspectorReadRecovery from '@/widgets/work-item-inspector/components/InspectorReadRecovery.vue'
import InspectorReferenceScope from '@/widgets/work-item-inspector/components/InspectorReferenceScope.vue'
import InspectorRelations from '@/widgets/work-item-inspector/components/InspectorRelations.vue'
import InspectorRenameDialog from '@/widgets/work-item-inspector/components/InspectorRenameDialog.vue'
import InspectorTriageDecision from '@/widgets/work-item-inspector/components/InspectorTriageDecision.vue'
import InspectorWriteActions from '@/widgets/work-item-inspector/components/InspectorWriteActions.vue'
import { agentCount } from '@/widgets/work-item-inspector/utils/agentUsage.ts'
import { followGuard } from '@/widgets/work-item-inspector/utils/guardStep.ts'
import { provideInspectorHistory } from '@/widgets/work-item-inspector/utils/inspectorHistory.ts'
import type { InspectorReturn } from '@/widgets/work-item-inspector/utils/inspectorReturn.ts'
import { inspectorTarget } from '@/widgets/work-item-inspector/utils/inspectorTarget.ts'
import { provideDraftSpace } from '@/widgets/work-item-inspector/utils/tabDraft.ts'
import { provideDraftGuard } from '@/widgets/work-item-inspector/utils/useDraftGuard.ts'
import { useFailureText } from '@/widgets/work-item-inspector/utils/useFailureText.ts'
import { useInspectorExecution } from '@/widgets/work-item-inspector/utils/useInspectorExecution.ts'
import { useInspectorRecord } from '@/widgets/work-item-inspector/utils/useInspectorRecord.ts'
import { useInspectorReturn } from '@/widgets/work-item-inspector/utils/useInspectorReturn.ts'
import { useInspectorSections } from '@/widgets/work-item-inspector/utils/useInspectorSections.ts'
import type { InspectorSection } from '@/widgets/work-item-inspector/utils/useInspectorSections.ts'
import { useInspectorWrites } from '@/widgets/work-item-inspector/utils/useInspectorWrites.ts'
import { useQuestionReveal } from '@/widgets/work-item-inspector/utils/useQuestionReveal.ts'
import { useTakeoverQuestion } from '@/widgets/work-item-inspector/utils/useTakeoverQuestion.ts'
import { useTriageFlow } from '@/widgets/work-item-inspector/utils/useTriageFlow.ts'
import { useWorkItemChain } from '@/widgets/work-item-inspector/utils/useWorkItemChain.ts'
import { watchInspectorRefresh } from '@/widgets/work-item-inspector/utils/watchInspectorRefresh.ts'

import LaunchDialog from '@/features/work-item-launch/LaunchDialog.vue'

import WorkBrief from '@/entities/work-item/components/WorkBrief.vue'
import WorkItemTiming from '@/entities/work-item/components/WorkItemTiming.vue'
import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'
import { reviewStep } from '@/entities/work-item/composables/reviewStep.ts'
import type { WorkFilterToken } from '@/entities/work-item/utils/workFilter.ts'
import { WORK_ITEM_TREE } from '@/entities/work-item/utils/workTree.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import type { ChainScope, WorkItemChain } from '@/shared/api/planningChainApi.ts'
import type {
  PlanningReadModel,
  PlanningWorkflow,
  WorkItemBrief,
} from '@/shared/api/planningModel.ts'
import { typedFailure } from '@/shared/api/typedFailure.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import { provideTranscriptScope } from '@/shared/lib/sessionReading.ts'
import { useShownCardTitle } from '@/shared/lib/shownCardTitle.ts'
import { useFocusThroughWait } from '@/shared/lib/useFocusThroughWait.ts'
import type { PlanningSpaceEntityRef } from '@/shared/types/reference.ts'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import DrawerFrame from '@/shared/ui/DrawerFrame.vue'
import PlatformStatePanel from '@/shared/ui/PlatformStatePanel.vue'
/**
 * One work item, opened by its reference.
 *
 * The sections are Valkama's, not an adapter's: an adapter supplies records, and
 * never markup for a panel. Three are live at this layer and five are declared
 * empty inside Overview, which is what keeps the shell honest while later layers
 * are still being built.
 *
 * The panel around the card is the page's and outlives it: this is one instance
 * per item, and its drafts, its place and where it returns to go with the item.
 * The panel asks `close` before it closes, so its Escape and its scrim pass the
 * draft guard as the card's own Close does.
 *
 * The head scrolls with the content and reads as who the item is, then what holds
 * for it, then what to do: the identity line in the bar, the title under it, on a goal or a
 * stage how much of its work is left and what is in the way (`InspectorGoalAnswer`), the
 * facts under that — the state as the menu that moves it, the priority and the parent,
 * then the holder with the one action at its end, then the labels — and the sections.
 * It used to put a full-width write row and a section before the facts, which started
 * half way down the drawer. The writes refuse rather than force: a refusal shows the
 * server's reason in the band under the bar, where it is seen however far down the
 * write was made, and overriding is a second, explicit answer rather than a default.
 *
 * A reference the service says names nothing is not a failure: there is nothing
 * to retry and no section to open. The card says so once, under a title that
 * already is the reference, with no identity line, no facts, no tabs and no
 * writes, and Close is the way on.
 *
 * A card whose record is being read stands with what the space already knows of it: its
 * identity line and its title, as they will read, over the outline of the rest. Nothing the
 * space does not know is guessed at: the facts and the tabs wait for the record, and a card
 * from a space that is not read, or one this space does not hold, waits whole.
 */
import SessionLink from '@/shared/ui/SessionLink.vue'
import TabPanel from '@/shared/ui/TabPanel.vue'
import TabStrip from '@/shared/ui/TabStrip.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import { useContentReplaced } from '@/shared/ui/useOverlayFocus.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  /** True while a related item was opened from inside this drawer. */
  canGoBack: boolean
  /** The project this item belongs to; empty in a global scope. */
  projectId: string
  reference: string
  refreshToken: number
  resourceRef: PlanningSpaceEntityRef
  workflow: PlanningWorkflow | null
  writable: boolean
  /** Moves when an agent changed; only the record is read again, not the chain. */
  agentsToken?: number
  board?: PlanningReadModel | null
  embedded?: boolean
  forcedRead?: number
  /** The item's kind as the host's model has it, so its usage can be read with its record. */
  historyEvent?: number
  kind?: string
  neighbours?: {
    changed: boolean
    next: string | null
    position: number | null
    previous: string | null
    total: number
  } | null
  /** The section the page it was opened from shows it on first; Back's place wins over it. */
  opensOn?: InspectorSection | null
  /**
   * The address names this card's own chain, in this scope: the graph was opened from the
   * card's Chain, and the card opens there, its chain in that scope and in view.
   */
  ownChain?: ChainScope | null
  /** The parent, which the record names only by id; the host's model knows it. */
  parent?: Pick<WorkItemBrief, 'kind' | 'reference'> | null
  /** An address asked this card to go to its waiting question. */
  questionAsked?: boolean | string
  /** Where this card was left, when Back is what opened it again. */
  returnTo?: InspectorReturn | null
  /**
   * The card's space is still being read. What the card takes from it, the workflow and the
   * parent, comes in afterwards into places the facts already hold for it.
   */
  spaceReading?: boolean
  suspended?: boolean
  timing?: WorkItemBrief['timing']
  transitionRequest?: string | null
  triageFocus?: boolean
  /** Where the card stands among those a triage review of the host's view goes through. */
  triagePlace?: { position: number; total: number } | null
}>()

const emit = defineEmits<{
  'back': []
  'chain': [chain: WorkItemChain]
  'changed': []
  'close': []
  /** A label pressed on the card, for the Work filter. */
  'filter': [token: WorkFilterToken]
  /** Another card opened from this one, and where this one was left. */
  'open': [reference: string, from: InspectorReturn]
  /** The address's order has reached this card and is spent, whatever it finds. */
  'question-taken': []
  'transition-request-taken': []
  /** The card under review is decided: left in triage or moved out of it. */
  'triage-decided': [reference: string]
  /** A neighbour in the view the card was opened from. */
  'visit': [reference: string]
}>()

const { t } = useI18n()
const renaming = ref(false)
const extraDate = ref('')
const showBrief = ref(false)
watch(
  () => props.reference,
  () => {
    renaming.value = false
    extraDate.value = ''
    showBrief.value = false
  },
)

const busy = ref(false)
const frame = ref<InstanceType<typeof DrawerFrame> | null>(null)
// A write disables the control it was sent from, a step's box or Stop: focus comes back to it.
useFocusThroughWait(
  () => frame.value?.$el as HTMLElement | undefined,
  () => busy.value,
)
const facts = ref<InstanceType<typeof InspectorFacts> | null>(null)
const overview = ref<InstanceType<typeof InspectorOverview> | null>(null)
/** Whether a question on the card waits for its answer, and what they are; the discussion knows. */
const questionWaits = ref(false)
const questions = ref<readonly InputRequestEntry[]>([])
provideDraftSpace(() => (props.writable ? props.resourceRef.resource_id : ''))
const {
  asking,
  discard,
  keep: keepEditing,
  follow,
  leave,
  unsaved,
  stash,
  recoverable,
  storageError,
} = provideDraftGuard()
// A program this computer lacks is said once for the card, under its facts.

const failureText = useFailureText()

const {
  item,
  load: loadResource,
  missing,
  pending,
  retryable: readRetryable,
  labelScope,
  hasUsage,
  state,
} = useInspectorRecord(props, (failure) => failureText(failure, 'workItem.loadFailed'))
provideTranscriptScope(() => props.writable)

// A tab waiting for its record has no Close to focus. Hand the keys to
// the first action when it arrives, only if focus still waits on the host.
const focusReadyCard = useContentReplaced()
watch(pending, (waiting) => {
  if (!waiting && props.embedded && frame.value?.$el.parentElement === document.activeElement)
    focusReadyCard()
})

// The chain is keyed by the item's own id, which only the loaded record carries,
// and re-read whenever the inspector itself refreshes: once per open, once per
// refresh, never twice for one answer. Like executions, the chain endpoint reads
// the primary store only, so an attached store's item asks it nothing. It is read
// before Relations opens.
const chain = useWorkItemChain(item, props)
const hasChain = computed(
  () => item.value && (WORK_ITEM_TREE.isContainer(item.value) || chain.grown.value),
)
/** The other ends of a task's own links, which its chain does not list again. */
const linked = computed(() => {
  const read = item.value
  return !read || WORK_ITEM_TREE.isContainer(read)
    ? null
    : new Set(read.links.map((link) => link.work_item_id))
})
const activityQuery = ref('')
const activityFilters = ref<Record<string, string>>({})
const executionQuery = ref('')
const executionFilters = ref<Record<string, string>>({})

watch([() => props.projectId, () => props.resourceRef.resource_id, () => props.reference], () => {
  activityQuery.value = ''
  activityFilters.value = {}
  executionQuery.value = ''
  executionFilters.value = {}
})

const { offersExecution, section, sections, shownSection, tabs } = useInspectorSections({
  writable: () => props.writable,
  scrollToStart: () => frame.value?.scrollToContent(),
  projectId: () => props.projectId,
  agents: () => (pending.value ? null : agentCount(item.value?.agents ?? [], labelScope.value)),
  hasUsage: () => hasUsage.value,
})

provideInspectorHistory(
  () => props.workflow,
  (id) => {
    activityQuery.value = `#${String(id)}`
    activityFilters.value = {}
    section.value = 'activity'
    return tabs.tab('activity')
  },
)

// Where the item stands is read once Relations is opened, and kept from then on.
watch(
  section,
  (shown) => {
    if (shown === 'relations') chain.placed.value = true
  },
  { immediate: true },
)
/** Every neighbour of the item is listed, and not only the nearest. */
const neighboursShown = ref(false)
watch(
  () => props.reference,
  () => {
    neighboursShown.value = false
  },
)

const analyticsOpen = computed(() => section.value === 'analytics')
async function load() {
  writeError.value = ''
  await loadResource()
}

/** The Retry pressed goes with the failure it answers, and focus must not go with it. */
function retryRead() {
  frame.value?.holdFocus()
  void load()
}

/** The review goes on once the card is decided, through the draft guard. */
function triageDecided() {
  const { reference } = props
  void leave(() => emit('triage-decided', reference))
}
const settling = ref(false)
async function reloaded() {
  settling.value = true
  await load()
  settling.value = false
  emit('changed')
}
const goOn = (reference: string) => void leave(() => emit('visit', reference))

const {
  attachMemory,
  cancelWatch,
  claim,
  closing,
  dismiss: dismissNotice,
  error: writeError,
  force,
  changeFacts,
  notice,
  release,
  takeOver,
  tick,
  undoLabel,
  undoFact,
  forgetUndo,
} = useInspectorWrites({
  busy,
  item,
  chain: chain.chain,
  changed: reloaded,
  failureText: (error) => failureText(typedFailure(error, 'mutation_failed')),
  load,
  reference: () => props.reference,
  workflow: () => props.workflow,
  writable: () => props.writable,
})
const { underReview } = useTriageFlow({
  item,
  place: () => props.triagePlace,
  writing: () => busy.value || settling.value,
  asking: () => Boolean(closing.shown.value ?? closing.asking.value ?? closing.dividing.value),
  decided: triageDecided,
})

watch(
  [() => props.transitionRequest, () => props.workflow, () => props.writable, facts, busy],
  ([state, workflow, writable, row, writing]) => {
    if (!state || !workflow || !row || !writable || writing) return
    const accepted = row.requestMove(state)
    if (accepted === undefined) return
    if (!accepted) writeError.value = t('workItem.refusal.guard.transition')
    emit('transition-request-taken')
  },
  { flush: 'post' },
)

// Read for an item the read found, again on every refresh, while the card offers it.
const launchable = computed(() =>
  Boolean(offersExecution.value && item.value && !WORK_ITEM_TREE.isContainer(item.value)),
)
const { running, openLaunch, submitLaunch, submitStop } = useInspectorExecution({
  busy,
  launchable: () => launchable.value,
  changed: reloaded,
  offered: () => offersExecution.value,
  readFor: () => (item.value ? `${item.value.work_item_id}:${props.refreshToken}` : ''),
  reference: () => props.reference,
})

watchInspectorRefresh(props, busy, {
  ready: () => (state.value.status === 'ready' ? item.value : null),
  load,
  refreshQuestions: () => void overview.value?.readQuestions(),
})

/** The item and its chain have both answered, so the body is as tall as it will be. */
const settled = () => item.value !== null && chain.answered.value

const chainSection = ref<InstanceType<typeof InspectorChain> | null>(null)

const { capture, holding, relationsOpened, rememberAnalytics } = useInspectorReturn({
  card: props,
  chain: chainSection,
  frame,
  read: () => item.value !== null,
  scope: chain.scope,
  section: shownSection,
  settled,
})

/** The head's answer leads to the work it speaks of: the contents in Relations, in view. */
async function openContents() {
  chain.setScope('tree')
  section.value = 'relations'
  await nextTick()
  // The strip's own move to the new section's top comes first (`scrollToStart`).
  await nextTick()
  const shown: unknown = chainSection.value?.$el
  if (!(shown instanceof HTMLElement)) return
  moveFocus(shown)
  shown.scrollIntoView({ block: 'start' })
}

/** Capture focus before the draft guard can take it away from the opening link. */
function openFrom(to: string, before?: () => void) {
  const point = capture(to)
  void follow(() => {
    before?.()
    emit('open', to, point)
  })
}

/** What the space knows of the card while its record is read. */
const known = computed(() =>
  pending.value
    ? (props.board?.work_items.find((entry) => entry.reference === props.reference) ?? null)
    : null,
)
const identified = computed(() => !missing.value && (!pending.value || known.value !== null))
const headless = computed(() => pending.value && known.value === null)
const outline = computed(() => (known.value ? 'cardBody' : 'card'))
const title = computed(() => item.value?.title || known.value?.title || props.reference)
/** One number is said once: the bar's place covers the review's while the view is all triage. */
const triagePlaced = computed(() => {
  const { neighbours, triagePlace } = props
  return neighbours?.position === triagePlace?.position && neighbours?.total === triagePlace?.total
})
const target = computed(() => inspectorTarget(props))
// The window says which card is open, by its title once that is known.
useShownCardTitle(() => {
  const here = target.value
  const card = item.value ?? known.value
  return here && card ? { ...here, title: card.title } : null
})
watch(
  () => {
    const request = reviewStep.value
    const here = target.value
    return request &&
      here &&
      item.value?.reference === here.reference &&
      overview.value &&
      request.target.reference === here.reference &&
      request.target.space_ref.data_scope_id === here.space_ref.data_scope_id &&
      request.target.space_ref.space_key === here.space_ref.space_key
      ? request
      : null
  },
  (request) => {
    if (!request) return
    reviewStep.value = null
    section.value = 'overview'
    void overview.value?.revealStep(request.id)
  },
  { immediate: true, flush: 'post' },
)
const takeover = useTakeoverQuestion(item, busy, claim, takeOver)

/** The band under the bar holds what has to be answered or read, and only while it does. */
const notices = computed(() =>
  [notice, writeError, undoLabel, takeover.question, asking, closing.inPlace].some(
    (part) => part.value,
  ),
)

/** The next step a guard asks for, taken where the inspector can take it. */
const onGuard = (guard: string) =>
  followGuard(guard, {
    claim,
    dismiss: dismissNotice,
    move: notice.value?.move,
    overview: overview.value,
    section,
  })

watch(
  () => props.historyEvent,
  (id, previous) => {
    if (id) section.value = 'activity'
    // An ordinary link can reuse the tab that showed an exact event.
    else if (previous) section.value = 'overview'
  },
  { immediate: true },
)
const { revealQuestion } = useQuestionReveal({
  asked: () => props.questionAsked ?? false,
  overview,
  section,
  settled,
  taken: () => emit('question-taken'),
})

/**
 * Leave this item — close it, step back, or open another — after asking when
 * that would drop a draft. The question stands under the bar; the drawer stays
 * usable underneath it, and the draft stays until the answer is to discard it.
 * The guard asks the same question for a departure the inspector did not start.
 */
const close = () => void leave(() => emit('close'))

const dirty = computed(() => unsaved.value.length > 0)
defineExpose({ close, openFrom, dirty })
</script>

<template>
  <DrawerFrame
    ref="frame"
    class="inspector-frame"
    :title="title"
    :action-anchor="facts?.actionCell"
    :embedded="embedded"
    :close-label="t('drawer.close')"
    :headless="headless"
    :holding="holding"
    @close="close"
  >
    <template #title>
      <span v-work-item-title="title" />
    </template>

    <template
      v-if="writable && identified"
      #title-actions
    >
      <VButton
        v-tooltip.name="t('workItem.rename.action')"
        variant="ghost"
        size="compact"
        :aria-label="t('workItem.rename.action')"
        :disabled="busy || !item"
        icon
        @click="renaming = true"
      >
        <VIcon name="edit" />
      </VButton>
      <InspectorRenameDialog
        v-if="item && renaming"
        :key="item.reference"
        :item="item"
        :reread="reloaded"
        @close="renaming = false"
      />
    </template>

    <template #controls>
      <InspectorNeighbours
        v-if="neighbours"
        :place="neighbours"
        @open="goOn"
      />
      <InspectorControls
        :back="canGoBack"
        :menu="writable && !missing && !pending"
        :brief="Boolean(item) && !missing && !pending"
        :takeover="takeover.entry.value"
        :reference="reference"
        :waiting="pending"
        @brief="showBrief = true"
        @back="void leave(() => emit('back'))"
      />
    </template>

    <template
      v-if="identified"
      #identity
    >
      <InspectorIdentity
        :target="target"
        :item="item ?? known"
        :reference="reference"
        :resource-ref="resourceRef"
        :timing="timing"
        @extra-date="extraDate = $event"
      />
    </template>

    <template
      v-if="item && !missing && writable"
      #action="{ pinned }"
    >
      <InspectorWriteActions
        :item="item"
        :busy="busy"
        :inactive="!pinned"
        @claim="claim"
        @release="release"
      />
    </template>

    <template
      v-if="item && !missing"
      #facts
    >
      <InspectorGoalAnswer
        v-if="chain.contents.value"
        :contents="chain.contents.value"
        :item="item"
        @contents="openContents"
        @open="openFrom"
      />
      <InspectorTriageDecision
        v-if="writable && underReview"
        :item="item"
        :place="triagePlace ?? null"
        :placed="triagePlaced"
        :take-focus="triageFocus"
        :busy="busy"
        @decided="triageDecided"
        @changed="emit('changed')"
      />
    </template>

    <template
      v-if="item && !missing"
      #properties="{ pinned }"
    >
      <InspectorFacts
        ref="facts"
        :action-pinned="pinned"
        :item="item"
        :workflow="workflow"
        :busy="busy"
        :writable="writable"
        :parent="parent"
        :space-reading="spaceReading"
        :asking="questionWaits"
        @question="revealQuestion"
        @claim="claim"
        @release="release"
        @fact="changeFacts"
        @filter="(token) => emit('filter', token)"
        @open="openFrom"
      />
      <!-- The date a phone's identity line has no room for: last, since it answers least. -->
      <span
        v-if="extraDate && !timing"
        class="inspector-updated"
        >{{ extraDate }}</span
      >
      <WorkItemTiming
        v-if="extraDate && timing"
        class="inspector-timing"
        :timing="timing"
        :updated-at="item.updated_at"
        standalone
      />
    </template>

    <template
      v-if="notices"
      #notices
    >
      <InspectorNotices
        :asking="asking"
        :busy="busy"
        :error="writeError"
        :notice="notice"
        :takeover="takeover.question.value"
        :unsaved="unsaved"
        :undo-label="undoLabel"
        :recoverable="recoverable"
        :storage-error="storageError"
        @undo="undoFact"
        @forget-undo="forgetUndo"
        @stash="stash"
        @discard="discard"
        @dismiss="dismissNotice"
        @force="force"
        @guard="onGuard"
        @keep="keepEditing"
        @keep-holder="takeover.keep"
        @take-over="takeover.confirm"
      />
    </template>

    <template
      v-if="!missing && !pending"
      #tabs
    >
      <TabStrip
        v-model="shownSection"
        class="inspector-tabs"
        :label="t('workItem.sections')"
        :sections="sections"
        :tabs="tabs"
      />
    </template>

    <InspectorReferenceScope
      :key="reference"
      :item="item"
      :space="resourceRef.resource_id"
      :writable="writable"
      @open="openFrom"
    >
      <DataEmptyState
        v-if="missing"
        :title="t('platform.failures.notFound')"
      />
      <PlatformStatePanel
        v-else
        :outline="outline"
        :state="state"
        :retryable="readRetryable"
        @retry="retryRead"
      >
        <template #default="{ payload }">
          <WorkBrief
            v-if="showBrief"
            :key="payload.work_item_id"
            :item="payload"
            :target="target"
            @close="showBrief = false"
          >
            <template
              v-if="payload.claim?.executor?.session"
              #destination
            >
              <div class="brief-destination">
                <span>{{ `${t('workBrief.destination')} ` }}</span>
                <SessionLink
                  :session="payload.claim.executor.session"
                  :agent="payload.claim.executor.agent"
                  :client="payload.claim.executor.family"
                  live
                />
              </div>
            </template>
          </WorkBrief>
          <InspectorReadRecovery
            v-if="state.status === 'degraded' && state.reason && readRetryable"
            @retry="retryRead"
          />
          <TabPanel
            class="inspector-panel"
            :tabs="tabs"
            :value="section"
          >
            <InspectorOverview
              v-show="section === 'overview'"
              ref="overview"
              v-model:asking="questionWaits"
              v-model:questions="questions"
              :item="payload"
              :reread="reloaded"
              :target="target"
              :writable="writable && !busy"
              @cancel-watch="cancelWatch"
              @hold-focus="frame?.holdFocus"
              @refresh="load"
              @resume="
                ({ key, to_check, reason, expected_revision }) =>
                  changeFacts({ state: key, to_check, reason, expected_revision })
              "
              @tick="tick"
            >
              <template #executor>
                <InspectorExecutorQuestions
                  v-if="writable && target"
                  :key="`${target.space_ref.data_scope_id}:${target.space_ref.space_key}:${payload.work_item_id}`"
                  :item="payload"
                  :target="target"
                  :refresh-token="refreshToken"
                  @refresh="load"
                />
              </template>
            </InspectorOverview>
            <!-- Keep a branch, a document search and the receipt of a related task with this card. -->
            <KeepAlive :key="`${resourceRef.resource_id}:${payload.work_item_id}:${projectId}`">
              <InspectorMemory
                v-if="section === 'memory'"
                :item="payload"
                :project-id="projectId"
                :writable="writable"
                :saving="busy"
                @attach="attachMemory"
              />
              <InspectorRelations
                v-else-if="section === 'relations'"
                v-model:opened="relationsOpened"
                :suspended="suspended"
                :chain="chain.chain.value"
                :space="resourceRef.resource_id"
                :item="payload"
                :reread="reloaded"
                :writable="writable && !busy"
                @graph="(shown) => emit('chain', shown)"
                @open="openFrom"
              >
                <template #place>
                  <InspectorPlace
                    v-if="chain.lastRoot.value"
                    v-model:all-shown="neighboursShown"
                    :beside="chain.beside"
                    :root="chain.lastRoot.value"
                    :space="chain.space.value"
                    @open="openFrom"
                  />
                </template>
                <InspectorChain
                  v-if="hasChain"
                  ref="chainSection"
                  :chain="chain.chain.value"
                  :failed="chain.failed.value"
                  :last-root="chain.lastRoot.value"
                  :linked="linked"
                  :loading="chain.loading.value"
                  :readable="writable"
                  :scope="chain.scope.value"
                  :space="chain.space.value"
                  @scope="chain.setScope"
                  @retry="chain.load"
                  @graph="(shown) => emit('chain', shown)"
                  @open="openFrom"
                />
              </InspectorRelations>
            </KeepAlive>
            <InspectorAgents
              v-if="section === 'agents' || section === 'analytics'"
              :analytics="analyticsOpen"
              :agents="payload.agents ?? []"
              @click="rememberAnalytics"
            />
            <InspectorExecution
              v-else-if="section === 'execution'"
              v-model:query="executionQuery"
              v-model:selected="executionFilters"
              :busy="busy"
              :error="running.error.value"
              :executions="running.executions.value"
              :history-stale="running.historyStale.value"
              :history-only="!launchable"
              :identity="`${projectId}:${resourceRef.resource_id}:${reference}`"
              :loading="running.loading.value"
              :stop-notice="running.stopNotice.value"
              :stop-unknown="running.stopUnknown.value"
              :checking="running.checking.value"
              :writable="writable"
              @launch="openLaunch"
              @check="running.checkHistory"
              @stop="submitStop"
            />
            <InspectorActivity
              v-else-if="section === 'activity'"
              v-model:query="activityQuery"
              v-model:selected="activityFilters"
              :item="payload"
              :event-id="historyEvent"
              :exact-readable="writable"
              :questions="questions"
              :workflow="workflow"
            />
          </TabPanel>
        </template>
      </PlatformStatePanel>
    </InspectorReferenceScope>
  </DrawerFrame>

  <LaunchDialog
    v-if="launchable"
    :key="running.launchDraft.value"
    :history-checked="running.historyChecked.value"
    :history-failed="running.historyStale.value || Boolean(running.error.value)"
    :open="running.launchOpen.value"
    :busy="busy"
    :error="running.launchError.value"
    :writing="running.launchWriting.value"
    :write-unconfirmed="running.launchUnknown.value"
    :capabilities="running.capabilities.value"
    :reference="reference"
    :repo="running.capabilities.value?.repository ?? ''"
    :title="title"
    @acknowledge-write="running.checkLaunch"
    @close="running.launchOpen.value = false"
    @submit="submitLaunch"
  />
  <InspectorActionDialogs :target="target" />
</template>

<style scoped src="./WorkItemInspector.css"></style>
