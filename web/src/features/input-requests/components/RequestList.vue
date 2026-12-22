<script setup lang="ts">
/**
 * The questions of one scope, with the state of reading them.
 *
 * Answering or declining a question removes the buttons that were focused, and
 * focus used to fall to the page under the dialog. The list moves it on: to the
 * next open question, or, with none left, to how the one just answered ended.
 * It went to the count line at the top once, which scrolled a long list away
 * from the card the reader was in. It moves on only from the question focus is
 * in: a reader who went elsewhere while the answer was out stays there, as the
 * question itself leaves them (`grantFocus`), and a reader who moved it to another control of the
 * same question while the answer was out stays on that control.
 *
 * A refresh the reader asked for that fails puts focus on the sentence saying
 * so, unless they have moved focus since they asked; one the poll started leaves
 * focus where it is.
 *
 * A question that stopped waiting can be removed from here. Focus goes to the question
 * after it, or the one before, and with none left to the way to read the list again.
 *
 * What stopped waiting and was put aside, with the person's other answers of the last day
 * (`answered`), stands folded under «Answered in a day (N)» after the rest, and opens in place,
 * where each can be read and changed. Its cards are drawn from the first time it is opened. What
 * waits carries its identity as `data-request-waiting`, which
 * is what the way through the list in the dialog's head counts and goes to.
 *
 * Where the list is told to (`recommendAll`), it offers to accept what is recommended in all its
 * blocks that wait (`RequestRecommendedAll`), and each of them is filled and written by its own
 * record, under no right to move focus: the reader stays on that action.
 *
 * Each question is the record of its kind (`kindRecord`): a choice of options, answered by its
 * form, or a kind its server purpose names, which shows its own content (`RequestKindSubject`)
 * and is answered by its kind's buttons, which say what they send over what the form holds: the
 * answer that takes a group of findings on names how many go once some are unticked
 * (`answersOver`).
 *
 * It shows one tab of the window at a time (`waitingTab`): the results to accept, or every other
 * question. Where the latter are of more than one kind, the window's menu shows all of them or
 * one kind's (`useKindTabs`). The list holds only the questions shown, so the way through it in
 * the dialog's head counts those, and focus moves on within it. What the menu needs to know of
 * the list, the kinds, whether several wait and its own actions, it reads from here.
 */
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { whenever } from '@vueuse/core'

import RequestCard from '@/features/input-requests/components/RequestCard.vue'
import RequestKindSubject from '@/features/input-requests/components/RequestKindSubject.vue'
import RequestListNotes from '@/features/input-requests/components/RequestListNotes.vue'
import RequestRecommendedAll from '@/features/input-requests/components/RequestRecommendedAll.vue'
import type { AnswerRead } from '@/features/input-requests/composables/useInputRequests.ts'
import { useKindTabs } from '@/features/input-requests/composables/useKindTabs.ts'
import { useQuestionRecords } from '@/features/input-requests/composables/useQuestionRecords.ts'
import { useQuestionSequence } from '@/features/input-requests/composables/useQuestionSequence.ts'
import type { Outcome } from '@/features/input-requests/composables/useRequestWrites.ts'
import { useUnderReader } from '@/features/input-requests/composables/useUnderReader.ts'
import { holdsDraft } from '@/features/input-requests/utils/answerChange.ts'
import { waitingTab } from '@/features/input-requests/utils/inboxTabs.ts'
import type { WaitingTab } from '@/features/input-requests/utils/inboxTabs.ts'
import type {
  QuestionRecord,
  RecommendedAnswer,
} from '@/features/input-requests/utils/questionRecord.ts'
import { requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'
import { EMPTY_DRAFT } from '@/features/input-requests/utils/validateAnswers.ts'
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import type { InputRequestEntry, InputRequestList } from '@/shared/api/inputRequestModel.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import { grantFocus, NO_FOCUS_RIGHT } from '@/shared/lib/focusRight.ts'
import type { FocusRight } from '@/shared/lib/focusRight.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import { useStagedRows } from '@/shared/ui/useStagedRows.ts'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = withDefaults(
  defineProps<{
    /** What stopped waiting and was put aside, and the day's answers, folded after the rest. */
    answered: InputRequestEntry[]
    drafts: Record<string, RequestDraft>
    /** What stands in its place: what waits, and what stopped waiting while it was read. */
    entries: InputRequestEntry[]
    failed: boolean
    loading: boolean
    partial: boolean
    result: InputRequestList | null
    /** The identities of the questions still waiting. */
    waiting: ReadonlySet<string>
    /** How the day's answers were read: any of them left out makes their number a floor. */
    answeredRead?: 'failed' | 'partial' | 'unread' | 'whole'
    answerReads?: Readonly<Record<string, AnswerRead>>
    /** It offers to accept what is recommended in all the blocks that wait. */
    recommendAll?: boolean
    sequence?: boolean
    /** How many sessions wait over the questions to answer, so that none is not said of both. */
    sessions?: number
  }>(),
  { answeredRead: 'whole', recommendAll: false, sequence: false, sessions: 0 },
)
const emit = defineEmits<{
  dismiss: [entry: InputRequestEntry]
  draft: [key: string, value: RequestDraft]
  empty: []
  refresh: []
  select: [target: PlanningTarget & { step?: string }]
  updated: [entry: InputRequestEntry]
}>()
const { t } = useI18n()
const tab = defineModel<WaitingTab>('waitingTab', { default: 'answer' })
const kindTab = defineModel<string>('kindTab', { default: 'all' })
const pinnedRequest = defineModel<string>('pinnedRequest', { default: '' })
// A poll runs every half minute. Once there is an answer it stays on screen
// while the next one is read, so neither the empty message nor a "checking"
// line blinks in and out of the layout on every poll; `aria-busy` says it.
const all = computed(() => [...props.entries, ...props.answered])
const ofTab = (entry: InputRequestEntry) => waitingTab(entry) === tab.value
const inPlace = computed(() => props.entries.filter((entry) => ofTab(entry)))
const empty = computed(
  () =>
    Boolean(props.result) &&
    !props.failed &&
    !inPlace.value.length &&
    !(tab.value === 'answer' && props.sessions),
)
const emptyLabel = computed(() => {
  if (props.result?.has_more) return t('requests.countIncomplete', { count: 0 })
  if (tab.value === 'accept')
    return t(props.partial ? 'requests.hub.partialNothingToAccept' : 'requests.hub.nothingToAccept')
  return t(props.partial ? 'requests.partialEmpty' : 'requests.empty')
})
/**
 * The questions of this tab still waiting. Answered ones stay on screen with their outcome, so
 * counting the cards said 2 beside a rail's 1.
 */
const waiting = computed(
  () => inPlace.value.filter((entry) => props.waiting.has(requestIdentity(entry))).length,
)
/** The same condition the rail's count carries as its plus: a source or a page was not read. */
const incomplete = computed(() => props.partial || Boolean(props.result?.has_more))
/** Whether a question here holds anything typed or chosen that a failed read must not cost. */
const drafted = computed(() =>
  props.entries.some((entry) => holdsDraft(entry.request, props.drafts[requestIdentity(entry)])),
)
/**
 * The first read, said as every wait is (`loadingPresence`): nothing for a read that
 * answers quickly, and once said, long enough to be read, with what it found held back
 * meanwhile. A poll with an answer on screen is no wait.
 */
const { shown: firstShown, held: firstHeld } = useLoadingPresence(
  () => props.loading && !props.result,
)
const { recordOf, answersOf, relatedQuestions } = useQuestionRecords(() => all.value, draftFor)
/** The kinds are of what to answer whichever tab is up, so the kind chosen outlives a visit. */
const kinds = useKindTabs(
  () =>
    props.entries.filter((entry) => waitingTab(entry) === 'answer').map((entry) => recordOf(entry)),
  () => props.waiting,
  kindTab,
)
const kindOptions = computed(() =>
  tab.value === 'answer' && kinds.offered.value ? kinds.options.value : [],
)
const inTab = (entry: InputRequestEntry) =>
  ofTab(entry) && (tab.value === 'accept' || kinds.shows(recordOf(entry).kind))
/** Whose blocks the one acceptance of what is recommended covers: a change of it starts afresh. */
const recommendedScope = computed(() => `${tab.value}:${kinds.tab.value}`)
/** What stands in the tab shown, and what was put aside of it, and how many that is. */
const shown = computed(() => props.entries.filter((entry) => inTab(entry)))
const shownAnswered = computed(() => props.answered.filter((entry) => inTab(entry)))
const cards: Record<string, CardHandle | null> = {}
const {
  pinned,
  queue,
  index,
  visible,
  waiting: shownWaiting,
  multiple,
  sequenceActive,
} = useQuestionSequence(shown, props, pinnedRequest)
// Draw the forms that fill the first screen before those below the fold.
// Every card owns its writes and its draft until the question leaves the list.
const root = ref<HTMLElement | null>(null)
const opening = useStagedRows({
  columns: [],
  root: () => document.documentElement,
  rows: () => visible.value,
  visible: () => root.value?.checkVisibility?.({ opacityProperty: true }) !== false,
})
// The list can open before its first read arrives. A later poll never stages it again.
whenever(() => !firstHeld.value && visible.value.length > 0, opening.stage, {
  immediate: true,
  once: true,
})
const staging = computed(() => opening.rows.value.length < visible.value.length)
const busyMark = computed(() => props.loading || staging.value || undefined)
const visibleEntries = computed(() => new Set(opening.rows.value))
const isVisible = (entry: InputRequestEntry) => visibleEntries.value.has(entry)
async function step(by: number) {
  const next = queue.value[index.value + by]
  if (!next) return
  pinned.value = requestIdentity(next)
  await nextTick()
  cards[pinned.value]?.takeFocus()
}
const answeredLabel = computed(() => {
  const { length } = shownAnswered.value
  if (props.answeredRead === 'whole') return t('requests.hub.answered', { count: length })
  return length
    ? t('requests.hub.answered', { count: `${length}+` })
    : t('requests.hub.answeredUnread')
})
type CardHandle = {
  $el: Element | null
  holdsAnswer: boolean
  focusOutcome: () => void
  holdsFocus: () => boolean
  send: (draft: RequestDraft, right: FocusRight) => Promise<Outcome>
  takeFocus: () => void
}
async function showRelated(entry: InputRequestEntry) {
  opening.showAll()
  tab.value = waitingTab(entry)
  if (!inTab(entry)) kinds.chosen.value = 'all'
  if (sequenceActive.value) pinned.value = requestIdentity(entry)
  await nextTick()
  cards[requestIdentity(entry)]?.takeFocus()
}
const errorLine = ref<HTMLElement | null>(null)
/** A refresh the reader pressed is still running; its failure is theirs to hear about. */
const asked = ref(false)
let refreshRight = NO_FOCUS_RIGHT
function expectRefresh() {
  asked.value = true
  refreshRight = grantFocus()
}
watch(
  () => props.loading,
  async (loading) => {
    if (loading || !asked.value) return
    asked.value = false
    if (!props.failed) return
    await nextTick()
    refreshRight.take(() => moveFocus(errorLine.value))
  },
)
async function dismiss(entry: InputRequestEntry) {
  const drawn = answeredOpen.value ? [...shown.value, ...shownAnswered.value] : shown.value
  const at = drawn.findIndex((candidate) => requestIdentity(candidate) === requestIdentity(entry))
  const neighbour = drawn[at + 1] ?? drawn[at - 1]
  emit('dismiss', entry)
  await nextTick()
  if (neighbour) cards[requestIdentity(neighbour)]?.takeFocus()
  else emit('empty')
}
/** Whether the keyboard is inside this question, which the list must not take away. */
function holdsFocus(entry: InputRequestEntry) {
  return cards[requestIdentity(entry)]?.holdsFocus() ?? false
}
const movesUnderReader = useUnderReader(root)
/** Whether putting this question aside now would move something from under the reader. */
function holdsReader(entry: InputRequestEntry) {
  const block = cards[requestIdentity(entry)]?.$el
  return block instanceof Element && movesUnderReader(block)
}
/** Folded until opened, and then open as the person left it while more is put aside. */
const answeredOpen = defineModel<boolean>('answeredOpen', { default: false })
/** A day can hold dozens of answers, each a whole form: none is drawn before it is asked for. */
const answeredDrawn = ref(false)
whenever(answeredOpen, () => (answeredDrawn.value = true), { immediate: true })
/** What an opened fold says while it holds no card: that it is read, failed, or is empty. */
const { shown: dayShown } = useLoadingPresence(
  () => answeredOpen.value && props.answeredRead === 'unread',
)
const dayText = computed(() => {
  if (props.answeredRead === 'failed') return t('requests.hub.answeredFailed')
  if (props.answeredRead === 'unread') return dayShown.value ? t('platform.states.loading') : ''
  return shownAnswered.value.length ? '' : t('requests.hub.answeredNone')
})
const visibleAnswers = computed(() => {
  const folded = answeredOpen.value && !sequenceActive.value ? shownAnswered.value : []
  return new Set(
    [...visible.value, ...folded]
      .filter((entry) => entry.request.status === 'answered')
      .map((entry) => requestIdentity(entry)),
  )
})
function seesAnswer(entry: InputRequestEntry) {
  return visibleAnswers.value.has(requestIdentity(entry))
}
watch([answeredOpen, kindTab, sequenceActive, tab], () => {
  if (visibleAnswers.value.size) emit('refresh')
})
function draftFor(entry: InputRequestEntry) {
  return props.drafts[requestIdentity(entry)] ?? EMPTY_DRAFT
}
/** The blocks that wait in the tab shown, as the records of their kinds. */
const waitingRecords = computed(() => shownWaiting.value.map((entry) => recordOf(entry)))
const recordDraft = (record: QuestionRecord) => draftFor(record.entry)
// The number stands on the tab. A line repeating it held the first question lower down, so it
// is said only to a screen reader, which hears it change.
const announcedOnly = computed(() => waiting.value > 0 && !props.failed && !firstHeld.value)
const statusText = computed(() => {
  if (firstHeld.value) return firstShown.value ? t('platform.states.loading') : ''
  if (props.failed) return t(drafted.value ? 'requests.error' : 'requests.errorBare')
  const count = waiting.value
  if (!count && !inPlace.value.length) return ''
  if (incomplete.value) return t('requests.countIncomplete', { count })
  if (!count) return t('requests.noneWaiting')
  return sequenceActive.value ? '' : t('requests.count', { count })
})
const review = ref<InstanceType<typeof RequestRecommendedAll> | null>(null)
const menuEntries = computed(() => review.value?.entries ?? [])
const held = (record: QuestionRecord) => cards[requestIdentity(record.entry)]?.holdsAnswer ?? true
/**
 * One block accepted as filled: the form holds what goes, so a write that fails keeps it, and
 * the block's own record writes it.
 */
async function sendFilled({ draft, record }: RecommendedAnswer): Promise<Outcome> {
  const key = requestIdentity(record.entry)
  if (held(record)) return 'held'
  emit('draft', key, draft)
  return (await cards[key]?.send(draft, NO_FOCUS_RIGHT)) ?? 'held'
}
/** What waits names itself to the way through the list in the head; nothing else does. */
function waitingMark(entry: InputRequestEntry) {
  const key = requestIdentity(entry)
  return props.waiting.has(key) ? key : undefined
}
/**
 * Moves focus on from the question once its answer has landed, under the answer's own right: a
 * person who has moved focus since the answer began keeps it where they put it.
 */
async function updated(entry: InputRequestEntry, right: FocusRight) {
  emit('updated', entry)
  const key = requestIdentity(entry)
  // A form still open keeps the keyboard, and a changed answer is still this question's.
  if (
    sequenceActive.value ||
    entry.request.status === 'pending' ||
    props.drafts[key]?.changing != null
  )
    return
  if (!cards[key]?.holdsFocus()) return
  await nextTick()
  if (entry.request.answer_version > 1) {
    right.take(() => cards[key]?.focusOutcome())
    return
  }
  const list = shown.value
  const at = list.findIndex((candidate) => requestIdentity(candidate) === key)
  const next = [...list.slice(at + 1), ...list.slice(0, Math.max(at, 0))].find((candidate) =>
    props.waiting.has(requestIdentity(candidate)),
  )
  right.take(() => {
    if (next) cards[requestIdentity(next)]?.takeFocus()
    else cards[key]?.focusOutcome()
  })
}
const firstQuestion = computed(() => index.value === 0)
const lastQuestion = computed(() => index.value + 1 >= queue.value.length)
/** Reserve the row with the first screen, even for a list drawn in batches. */
const navigationCount = computed(() =>
  firstHeld.value || sequenceActive.value ? 0 : shownWaiting.value.length,
)
defineExpose({
  expectRefresh,
  holdsFocus,
  holdsReader,
  kindOptions,
  menuEntries,
  multiple,
  navigationCount,
  seesAnswer,
})
</script>

<template>
  <div
    ref="root"
    class="request-list"
    :aria-busy="busyMark"
  >
    <!-- Stands from the start of the first read, so the wait's word, written into its
         status line only once the wait is shown, is announced. -->
    <div
      v-if="statusText || firstHeld || waiting"
      class="request-toolbar"
      :class="{ 'visually-hidden': announcedOnly && !sequenceActive }"
    >
      <p
        v-if="failed"
        ref="errorLine"
        class="request-error focus-landing"
        role="alert"
        tabindex="-1"
      >
        {{ statusText }}
      </p>
      <p
        v-else-if="statusText || firstHeld"
        class="request-status"
        role="status"
      >
        {{ statusText }}
      </p>
      <div
        v-if="sequenceActive"
        class="sequence-nav"
        role="group"
        :aria-label="t('requests.kinds.sequence')"
      >
        <VButton
          size="compact"
          :disabled="firstQuestion"
          @click="step(-1)"
          >{{ t('requests.hub.previous') }}</VButton
        >
        <span role="status">{{ t('requests.hub.place', { n: index + 1, m: queue.length }) }}</span>
        <VButton
          size="compact"
          :disabled="lastQuestion"
          @click="step(1)"
          >{{ t('requests.hub.next') }}</VButton
        >
      </div>
    </div>
    <!-- What the first read found is held back while its wait is shown. -->
    <template v-if="!firstHeld">
      <RequestListNotes :result="result" />
      <DataEmptyState
        v-if="empty"
        :title="emptyLabel"
        compact
      />
      <div
        class="request-panel"
        data-hint-walk
      >
        <RequestRecommendedAll
          v-if="recommendAll && !sequenceActive"
          ref="review"
          :scope="recommendedScope"
          :draft-of="recordDraft"
          :records="waitingRecords"
          :held="held"
          :send="sendFilled"
        />
        <RequestCard
          v-for="entry in entries"
          :key="requestIdentity(entry)"
          :ref="(card) => (cards[requestIdentity(entry)] = card as CardHandle | null)"
          :shown="isVisible(entry)"
          :answer-read="answerReads?.[requestIdentity(entry)]"
          :sequence="sequenceActive && isVisible(entry)"
          :entry="entry"
          :draft="draftFor(entry)"
          :kind="recordOf(entry).kind"
          :answers="answersOf(entry)"
          :data-request-waiting="waitingMark(entry)"
          standalone
          @update:draft="emit('draft', requestIdentity(entry), $event)"
          @updated="updated"
          @dismiss="dismiss"
          @select="emit('select', $event)"
        >
          <template #subject="{ disabled }">
            <RequestKindSubject
              :entry="entry"
              :kind="recordOf(entry).kind"
              :related="relatedQuestions(entry)"
              :partial="incomplete || failed"
              :disabled="disabled"
              :draft="draftFor(entry)"
              @condition="emit('select', { ...entry.target, step: $event })"
              @question="showRelated"
              @update:draft="emit('draft', requestIdentity(entry), $event)"
            />
          </template>
        </RequestCard>
        <VDisclosure
          v-if="result"
          v-show="!sequenceActive"
          v-model:open="answeredOpen"
        >
          <template #summary>{{ answeredLabel }}</template>
          <div
            v-if="answeredDrawn"
            class="request-answered"
          >
            <p
              v-if="dayText"
              class="request-status"
              role="status"
            >
              {{ dayText }}
            </p>
            <RequestCard
              v-for="entry in answered"
              :key="requestIdentity(entry)"
              :ref="(card) => (cards[requestIdentity(entry)] = card as CardHandle | null)"
              :shown="!sequenceActive && inTab(entry)"
              :answer-read="answerReads?.[requestIdentity(entry)]"
              :entry="entry"
              :draft="draftFor(entry)"
              standalone
              @update:draft="emit('draft', requestIdentity(entry), $event)"
              @updated="updated"
              @dismiss="dismiss"
              @select="emit('select', $event)"
            />
          </div>
        </VDisclosure>
      </div>
    </template>
  </div>
</template>

<style scoped>
.sequence-nav {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

/* The column is the list's width, whatever a card holds that will not break. */
.request-list {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  min-width: 0;
}

/* The questions of the tab shown, and what was put aside, stand at the list's own step. */
.request-panel,
.request-answered {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
}

/* The way through the questions one at a time sits with their failure. */
.request-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
  align-items: center;
}

.request-status,
.request-error {
  flex: 1 1 10ch;
  min-width: min(10ch, 100%);
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-note);
}

.request-error {
  color: var(--color-danger);
}
</style>
