<script setup lang="ts">
/**
 * The questions waiting for an answer, every space's, or those on what one space's board holds
 * when the window was opened from a place narrowed to it (`scope`), narrowed to its project too
 * when the place was, and to the tasks of the Volumes page's kind and label when the page has
 * them. Findings always cover each space's whole stack. Results keep the task filters within the
 * primary store. Questions name the space, the project by its name
 * as the context bar names it, the kind and the label, and the subtitle says it; the chip is the
 * way back to every space's questions (`all`). The rail's count is always every space's: a
 * second reader keeps it while the list is narrowed.
 */
import { computed, reactive, ref, useSlots, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import RequestNavigator from '@/features/input-requests/components/RequestNavigator.vue'
import RequestTriageDue from '@/features/input-requests/components/RequestTriageDue.vue'
import { useInputRequests } from '@/features/input-requests/composables/useInputRequests.ts'
import type { PendingCount } from '@/features/input-requests/composables/useInputRequests.ts'
import { holdsDraft } from '@/features/input-requests/utils/answerChange.ts'
import { questionScopeWords } from '@/features/input-requests/utils/questionScopeWords.ts'
import { requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'
import { requestListView } from '@/features/input-requests/utils/requestListView.ts'
import { hasDraft } from '@/features/input-requests/utils/validateAnswers.ts'
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import { DIALOG_ROOM_BESIDE_DOCUMENT } from '@/shared/lib/shellLayout.ts'
import { distinguishedSpaceName, useSpaceNames } from '@/shared/lib/spaceNames.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import type { OverlayPaneNames, PaneFit } from '@/shared/ui/overlayPanes.ts'
import ScopeChip from '@/shared/ui/ScopeChip.vue'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'
import SourceCoverageNotes from '@/shared/ui/SourceCoverageNotes.vue'
import { useTabIds } from '@/shared/ui/tabIds.ts'
import TabPanel from '@/shared/ui/TabPanel.vue'
import TabStrip from '@/shared/ui/TabStrip.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  open: boolean
  pane?: OverlayPaneNames | null
  resultsLabel?: string
  resultsOutside?: boolean
  /** The space and its project, or every space, and the tasks whose questions the list shows. */
  scope?: QuestionScope | null
}>()
const emit = defineEmits<{
  'all': []
  'narrow': [scope: QuestionScope]
  'close': []
  'count': [value: PendingCount | null]
  'open': [route: PlatformRoute]
  'pane-close': []
  'pane-fit': [fit: PaneFit | null]
  'refresh-results': []
  'select': [target: PlanningTarget]
}>()
const { t } = useI18n()
const RequestList = requestListView.component
const sequence = ref(false)
const view = computed(() => (sequence.value ? 'single' : 'list'))
const modes = computed(() => [
  { value: 'list', label: t('requests.kinds.listView') },
  { value: 'single', label: t('requests.kinds.singleView') },
])
const kindTab = ref('all')
const pinnedRequest = ref('')
const drafts = ref<Record<string, RequestDraft>>({})
/** The list on show; until its code is resident it holds nothing a reader is in. */
const list = ref<Partial<InstanceType<typeof RequestList>> | null>(null)
/** A question answered elsewhere stays while it holds something typed, chosen or focused here. */
const holding = (entry: InputRequestEntry) =>
  holdsDraft(entry.request, drafts.value[requestIdentity(entry)]) ||
  (list.value?.holdsFocus?.(entry) ?? false)
/**
 * A question that stopped waiting is put aside under «Answered» at the first read after which
 * it holds nothing typed or chosen, no form of a change stands open in it, and neither the
 * pointer nor the keyboard is in it or after it in the list, which it would move from under them.
 */
function settles(entry: InputRequestEntry) {
  const draft = drafts.value[requestIdentity(entry)]
  const kept = Boolean(draft && (draft.changing !== null || hasDraft(draft)))
  return !kept && !(list.value?.holdsReader?.(entry) ?? false)
}
const slots = useSlots()
const section = ref<string>('questions')
const seesAnswer = (entry: InputRequestEntry) =>
  props.open &&
  section.value === 'questions' &&
  document.visibilityState !== 'hidden' &&
  Boolean(list.value?.seesAnswer?.(entry))
const everywhere = reactive(
  useInputRequests(
    () => 'all',
    holding,
    settles,
    (entry) => !props.scope && seesAnswer(entry),
  ),
)
const within = reactive(useInputRequests(() => props.scope ?? null, holding, settles, seesAnswer))
/** The reader the list shows: the space's while the window is narrowed to one. */
const shown = computed(() => (props.scope ? within : everywhere))
const inPlace = computed(() =>
  shown.value.entries.filter((entry) => !(requestIdentity(entry) in shown.value.settled)),
)
const answered = computed(() =>
  shown.value.entries.filter((entry) => requestIdentity(entry) in shown.value.settled),
)
const waiting = computed(
  () =>
    new Set(
      shown.value.entries
        .filter((entry) => shown.value.waits(entry))
        .map((entry) => requestIdentity(entry)),
    ),
)
/** Each panel stays mounted while hidden so typing, selection and pending writes survive
 * a visit to a different section. Only questions participate in answer navigation. */
const tabs = useTabIds()
const { shown: findingWait, held: findingHeld } = useLoadingPresence(
  () => shown.value.loading && !shown.value.result,
)
const findingsLoading = computed(() => (findingWait.value ? t('platform.states.loading') : ''))
const noFindings = computed(() =>
  t(shown.value.partial ? 'requests.hub.noFindingsChecked' : 'requests.hub.noFindings'),
)
const navigationCount = computed(() =>
  section.value === 'questions' ? (list.value?.navigationCount ?? 0) : 0,
)
const due = computed(() => shown.value.result?.triage_due ?? [])
const sections = computed(() => {
  const count = due.value.reduce((sum, line) => sum + line.count, 0)
  const choices = [
    { value: 'questions', label: t('requests.hub.questions') },
    {
      value: 'findings',
      label: count
        ? t('requests.hub.findingsCount', {
            count: shown.value.partial ? `${count}+` : count,
          })
        : t('requests.hub.findings'),
    },
  ]
  if (slots.results)
    choices.push({ value: 'results', label: props.resultsLabel || t('requests.hub.resultsTab') })
  return choices
})
const spaces = useSpaceNames()
const words = computed(() =>
  questionScopeWords(props.scope ?? null, spaces.value, t, {
    section: section.value,
    outside: props.resultsOutside,
  }),
)
const directoryQuestions = computed(
  () => section.value === 'questions' && (!props.scope || props.scope.ownQuestionsOnly),
)
const subtitle = computed(() => (directoryQuestions.value ? '' : words.value.subtitle))
const choices = computed(() =>
  spaces.value.flatMap(({ data_scope_id, space_key }) => {
    const space = { data_scope_id, space_key }
    const name = distinguishedSpaceName(spaces.value, space)
    const scope = { space, project: null, kinds: [], labels: [] }
    return [
      {
        value: JSON.stringify([space, 'own']),
        label: t('requests.ownSpace', { space: name }),
        scope: { ...scope, ownQuestionsOnly: true },
      },
      {
        value: JSON.stringify([space, 'board']),
        label: t('requests.scopeSpace', { space: name }),
        scope,
      },
    ]
  }),
)
function narrow(value: string) {
  const choice = choices.value.find((option) => option.value === value)
  if (choice) emit('narrow', choice.scope)
}
const hasVisibleAnswer = () => shown.value.entries.some((entry) => seesAnswer(entry))
const refreshButton = ref<InstanceType<typeof VButton> | null>(null)
const refreshHint = computed(() =>
  section.value === 'results' ? t('requests.hub.refreshResults') : t('requests.hub.refreshLists'),
)
function focusRefresh() {
  moveFocus(refreshButton.value?.$el as HTMLElement | undefined)
}
/** Questions and findings share a read. Results belong to the primary store. */
function refreshSection() {
  if (section.value === 'results') {
    emit('refresh-results')
    return
  }
  if (section.value === 'questions') list.value?.expectRefresh?.()
  refresh()
}
function refresh() {
  if (shown.value.loading && hasVisibleAnswer()) {
    shown.value.readAgain()
  } else void shown.value.refresh()
}
function changed(entry: InputRequestEntry) {
  shown.value.changed(entry)
}
function remove(entry: InputRequestEntry) {
  delete drafts.value[requestIdentity(entry)]
  shown.value.dismiss(entry)
}
watch(
  () => everywhere.count,
  (value) => emit('count', value),
  { immediate: true },
)
// Choose the initial section before rendering. While open, it is the reader's choice.
watch(
  () => props.open,
  (open) => {
    if (open) section.value = 'questions'
  },
)
// The dialog's forms can be gone while their drafts and the last list remain.
// A reopened form cannot rely on that list to retry a refused or interrupted write.
watch(
  [() => props.open, section],
  ([open, tab], [wasOpen]) => {
    if (!open) return
    if (!wasOpen && shown.value.entries.length) shown.value.readAgain()
    else if (!wasOpen || (tab === 'questions' && hasVisibleAnswer())) refresh()
  },
  { flush: 'post' },
)
</script>

<template>
  <DialogFrame
    placement="start"
    :open="open"
    :title="t('requests.title')"
    :subtitle="subtitle"
    :close-label="t('requests.close')"
    :pane="pane"
    :pane-room="DIALOG_ROOM_BESIDE_DOCUMENT"
    steady-scroll
    @close="emit('close')"
    @pane-close="emit('pane-close')"
    @pane-fit="(fit) => emit('pane-fit', fit)"
  >
    <div class="hub">
      <div
        v-if="directoryQuestions"
        class="directory-questions"
      >
        <ChoiceSelect
          v-if="!scope && choices.length"
          size="compact"
          :options="choices"
          :label="words.subtitle"
          :placeholder="words.subtitle"
          model-value=""
          @update:model-value="narrow"
        />
        <span v-else>{{ words.subtitle }}</span>
        <VButton
          v-if="scope"
          variant="text"
          :aria-label="words.exit"
          @click="emit('all')"
          >{{ words.chip }}</VButton
        >
      </div>
      <ScopeChip
        v-else-if="words.chip"
        class="requests-scope"
        data-part="scope"
        :label="words.chip"
        :exit-label="words.exit"
        @exit="emit('all')"
      />
      <div class="hub-sections">
        <TabStrip
          v-model="section"
          :label="t('requests.hub.sections')"
          :sections="sections"
          :tabs="tabs"
        />
      </div>
      <TabPanel
        v-show="section === 'questions'"
        class="hub-panel"
        value="questions"
        :tabs="tabs"
      >
        <RequestList
          ref="list"
          v-model:kind-tab="kindTab"
          v-model:pinned-request="pinnedRequest"
          :sequence="sequence"
          :entries="inPlace"
          :answered="answered"
          :answer-reads="shown.answerReads"
          :waiting="waiting"
          :result="shown.result"
          :loading="shown.loading"
          :failed="shown.failed"
          :partial="shown.partial"
          :drafts="drafts"
          recommend-all
          @empty="focusRefresh"
          @refresh="refresh"
          @updated="changed"
          @dismiss="remove"
          @draft="(key, value) => (drafts[key] = value)"
          @select="emit('select', $event)"
        >
          <template #mode="{ multiple }">
            <SegmentedControl
              v-if="multiple"
              size="compact"
              :label="t('requests.kinds.view')"
              :model-value="view"
              :options="modes"
              @update:model-value="sequence = $event === 'single'"
            />
          </template>
        </RequestList>
      </TabPanel>
      <TabPanel
        v-show="section === 'findings'"
        class="hub-panel"
        value="findings"
        :tabs="tabs"
      >
        <span
          v-if="findingHeld"
          role="status"
          >{{ findingsLoading }}</span
        >
        <div
          v-else-if="shown.failed || shown.partial"
          role="status"
        >
          <span v-if="shown.failed">{{ t('requests.hub.findingsFailed') }}</span>
          <SourceCoverageNotes
            v-if="section === 'findings'"
            :coverage="shown.result?.coverage ?? []"
          />
        </div>
        <RequestTriageDue
          v-if="!findingHeld && due.length"
          :lines="due"
          @open="emit('open', $event)"
        />
        <DataEmptyState
          v-else-if="!findingHeld && shown.result && !shown.failed"
          :title="noFindings"
          compact
        />
      </TabPanel>
      <TabPanel
        v-if="$slots.results"
        v-show="section === 'results'"
        class="hub-panel"
        value="results"
        :tabs="tabs"
      >
        <slot name="results" />
      </TabPanel>
    </div>
    <template #tools>
      <VButton
        v-if="section !== 'results' || !resultsOutside"
        ref="refreshButton"
        v-tooltip.detail="refreshHint"
        variant="ghost"
        :aria-label="t('requests.refresh')"
        icon
        @click="refreshSection"
      >
        <VIcon name="refresh" />
      </VButton>
    </template>
    <template #actions="{ scroller }">
      <RequestNavigator
        v-if="navigationCount > 1"
        :scroller="scroller"
        :total="navigationCount"
      />
    </template>
    <template #pane>
      <slot name="pane" />
    </template>
  </DialogFrame>
</template>

<style scoped>
/* The dialog grid sizes this row to the full height of its contents.
   A horizontal scroller directly in the grid can get a zero-height row
   under pressure, leaving the following panel on top of its tabs. */
.hub-sections {
  min-width: 0;
}

.hub,
.hub-panel {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  min-width: 0;
}

.directory-questions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  color: var(--color-text-muted);
  font: var(--font-note);
  overflow-wrap: anywhere;
}

/* The body is a grid, which would stretch the chip across the window. */
.requests-scope {
  justify-self: start;
}
</style>
