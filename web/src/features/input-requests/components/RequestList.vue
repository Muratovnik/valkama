<script setup lang="ts">
/**
 * The questions of one scope: the list to choose one from (`RequestIndex`) and beside it the one
 * on show, with what its task has come to (`RequestItemContext`). Where there is no room for both
 * (`narrow`) they stand in turn, and so they do for a person who answers one at a time
 * (`sequence`), who is never shown the list.
 *
 * Which question is on show is the host's to keep (`chosen`, `choose`). With none the first that
 * waits is put there, in place of the address that named none; a person's own choice is a step of
 * the history. On a narrow screen nobody chooses for them: the list is what stands first.
 *
 * Answering or declining a question puts the next open one on show, with focus on it, as long as
 * the reader is still where the answer left them: one who went elsewhere while the answer was out
 * stays there, as the question itself leaves them (`grantFocus`), and one who moved it to another
 * control of the same question stays on that control. The answered one also stays on show where
 * there is something to read in how it ended: a changed answer, one that carried nothing out, one
 * whose status was asked for, and any while they are answered one at a time. With none left open
 * it stays, and focus goes to how it ended.
 *
 * A refresh the reader asked for that fails puts focus on the sentence saying
 * so, unless they have moved focus since they asked; one the poll started leaves
 * focus where it is.
 *
 * A question that stopped waiting can be removed from here. The one after it comes on show, or
 * the one before, and with none left focus goes to the way to read the list again.
 *
 * What stopped waiting and was put aside, with the person's other answers of the last day
 * (`answered`), stands folded under «Answered in a day (N)» after the rest, where each can be
 * chosen, read and changed. What waits carries its identity as `data-request-waiting`.
 *
 * Every question keeps its record in the page while it is in the list, drawn or not, so a write
 * under way goes on and lands when another question is on show.
 *
 * Where the list is told to (`recommendAll`), it offers to accept what is recommended in all its
 * blocks that wait (`RequestRecommendedAll`), what the agents propose included, and each of them
 * is written by its own record, under no right to move focus: the reader stays on that action.
 *
 * Each question is the record of its kind (`kindRecord`): a choice of options, answered by its
 * form, or a kind its server purpose names, which shows its own content (`RequestKindSubject`)
 * and is answered by its kind's buttons, which say what they send over what the form holds: the
 * answer that takes a group of findings on names how many go once some are unticked
 * (`answersOver`).
 *
 * It shows one tab of the section at a time (`waitingTab`): the results to accept, or every other
 * question. Where the latter are of more than one kind, the section's menu shows all of them or
 * one kind's (`useKindTabs`), and the way through them and focus moving on keep to those shown.
 * What the menu and that way need to know of the list, the kinds, whether several wait, its own
 * actions and the place of the one on show, they read from here.
 */
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { until, whenever } from '@vueuse/core'

import RequestCard from '@/features/input-requests/components/RequestCard.vue'
import RequestIndex from '@/features/input-requests/components/RequestIndex.vue'
import RequestItemContext from '@/features/input-requests/components/RequestItemContext.vue'
import RequestKindSubject from '@/features/input-requests/components/RequestKindSubject.vue'
import RequestListNotes from '@/features/input-requests/components/RequestListNotes.vue'
import RequestRecommendedAll from '@/features/input-requests/components/RequestRecommendedAll.vue'
import type { AnswerRead } from '@/features/input-requests/composables/useInputRequests.ts'
import { useKindTabs } from '@/features/input-requests/composables/useKindTabs.ts'
import { useQuestionRecords } from '@/features/input-requests/composables/useQuestionRecords.ts'
import { useQuestionWay } from '@/features/input-requests/composables/useQuestionWay.ts'
import type { Outcome } from '@/features/input-requests/composables/useRequestWrites.ts'
import { useUnderReader } from '@/features/input-requests/composables/useUnderReader.ts'
import { holdsDraft } from '@/features/input-requests/utils/answerChange.ts'
import { waitingTab } from '@/features/input-requests/utils/inboxTabs.ts'
import type { WaitingTab } from '@/features/input-requests/utils/inboxTabs.ts'
import type {
  QuestionRecord,
  RecommendedAnswer,
} from '@/features/input-requests/utils/questionRecord.ts'
import { requestIdentity, targetIdentity } from '@/features/input-requests/utils/requestIdentity.ts'
import { EMPTY_DRAFT } from '@/features/input-requests/utils/validateAnswers.ts'
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import type { InputRequestEntry, InputRequestList } from '@/shared/api/inputRequestModel.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import { grantFocus, NO_FOCUS_RIGHT } from '@/shared/lib/focusRight.ts'
import type { FocusRight } from '@/shared/lib/focusRight.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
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
    /** The section is on the screen: nothing is put on show in one that is not. */
    active?: boolean
    /** How the day's answers were read: any of them left out makes their number a floor. */
    answeredRead?: 'failed' | 'partial' | 'unread' | 'whole'
    answerReads?: Readonly<Record<string, AnswerRead>>
    /** The question on show. */
    chosen?: InputRequestEntry | undefined
    /** The address names a question, which is on show or looked for (`seeking`). */
    named?: boolean
    /** The list and the question stand in turn: there is no room for both. */
    narrow?: boolean
    /** It offers to accept what is recommended in all the blocks that wait. */
    recommendAll?: boolean
    /** How the read of a question no list brought goes. */
    seeking?: 'failed' | 'missing' | 'reading' | null
    /** One question at a time. */
    sequence?: boolean
    /** How many sessions wait over the questions to answer, so that none is not said of both. */
    sessions?: number
  }>(),
  {
    active: true,
    answeredRead: 'whole',
    chosen: undefined,
    named: false,
    narrow: false,
    recommendAll: false,
    seeking: null,
    sequence: false,
    sessions: 0,
  },
)
const emit = defineEmits<{
  choose: [entry: InputRequestEntry | null, mode: 'push' | 'replace']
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
// A poll runs every half minute. Once there is an answer it stays on screen
// while the next one is read, so neither the empty message nor a "checking"
// line blinks in and out of the layout on every poll; `aria-busy` says it.
const all = computed(() => [...props.entries, ...props.answered])
/**
 * One card per question in an order of its own. A question put aside moves in the list, and a
 * card that moved with it in the page would drop the focus inside it.
 */
const standing = computed(() =>
  all.value
    .map((entry) => ({ entry, key: requestIdentity(entry) }))
    .sort((a, b) => (a.key < b.key ? -1 : 1)),
)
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
/** What the reading of a question no list brought came to, said in its place. */
const { shown: seekingShown } = useLoadingPresence(() => props.seeking === 'reading')
const seekingText = computed(() => {
  if (props.seeking === 'reading') return seekingShown.value ? t('platform.states.loading') : ''
  return props.seeking ? t(`requests.hub.question.${props.seeking}`) : ''
})
const { recordOf, recordOver, answersOf, relatedQuestions } = useQuestionRecords(
  () => all.value,
  draftFor,
)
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
  after,
  at,
  chosenKey,
  multiple,
  queue,
  sequenceActive,
  waiting: shownWaiting,
} = useQuestionWay(shown, props)
const reader = ref<HTMLElement | null>(null)
const index = ref<HTMLElement | null>(null)
const rows = ref<InstanceType<typeof RequestIndex> | null>(null)
const answeredRows = ref<InstanceType<typeof RequestIndex> | null>(null)
const answeredFold = ref<InstanceType<typeof VDisclosure> | null>(null)
const rowOf = (key: string) => rows.value?.rowOf(key) ?? answeredRows.value?.rowOf(key)
/** Where the list takes the keyboard back: at this question, else at its Tab stop, else its end. */
const wayIn = (key: string) =>
  rowOf(key) ??
  rows.value?.stopRow() ??
  (answeredFold.value?.$el as HTMLElement | undefined)?.querySelector<HTMLElement>('button')

/** The list and the question stand in turn, and which of the two stands now. */
const inTurn = computed(() => props.narrow && !sequenceActive.value)
const onQuestion = computed(() => props.chosen !== undefined || props.seeking !== null)
const listShown = computed(() => !sequenceActive.value && !(inTurn.value && onQuestion.value))
/** Sessions alone wait: they are read in the list, and there is no question to stand beside it. */
const sessionsAlone = computed(
  () => tab.value === 'answer' && Boolean(props.sessions) && !shownWaiting.value.length,
)
const readerShown = computed(() => onQuestion.value || !(inTurn.value || sessionsAlone.value))

/** The first that waits goes on show where the address names none and nobody has to choose. */
const opening = computed(() =>
  props.active && !firstHeld.value && !inTurn.value && !props.named
    ? shownWaiting.value[0]
    : undefined,
)
whenever(opening, (entry) => emit('choose', entry, 'replace'), { immediate: true })
/** An address may name a question of another kind than the one shown, which then gives way. */
watch(
  () => props.chosen,
  (entry) => {
    if (entry && ofTab(entry) && !inTab(entry)) kinds.chosen.value = 'all'
  },
)
watch(kinds.tab, async () => {
  await nextTick()
  const { chosen } = props
  if (!chosen || !ofTab(chosen) || inTab(chosen)) return
  const first = shownWaiting.value[0] ?? shown.value[0]
  emit('choose', (!inTurn.value && first) || null, 'replace')
})

/** The question focus goes to once it is on show, under the right of what sends it there. */
let landing: { key: string; right: FocusRight } | null = null
function arrive() {
  if (landing?.key !== chosenKey.value) return
  const { key, right } = landing
  landing = null
  right.take(() => cards[key]?.takeFocus())
}
function showNext(entry: InputRequestEntry, right: FocusRight, mode: 'push' | 'replace') {
  landing = { key: requestIdentity(entry), right }
  if (landing.key === chosenKey.value) arrive()
  else emit('choose', entry, mode)
}
watch(
  [chosenKey, onQuestion],
  async ([key, on], [before, wasOn]) => {
    if (key !== before) {
      if (before && reader.value) reader.value.scrollTop = 0
      arrive()
    }
    if (on || !wasOn || !inTurn.value) return
    // Back in the list: what held focus went with the question, so its row takes it. One that is
    // gone, or stands under the closed fold of the day's answers, has no row to give.
    await nextTick()
    NO_FOCUS_RIGHT.take(() => moveFocus(wayIn(before)))
  },
  { flush: 'post' },
)
/** A row chosen beside the question keeps focus; one that gives way to it hands focus over. */
function choose(entry: InputRequestEntry) {
  if (inTurn.value || requestIdentity(entry) === chosenKey.value)
    showNext(entry, grantFocus(), 'push')
  else emit('choose', entry, 'push')
}
function go(place: number) {
  const next = queue.value[place]
  if (next) emit('choose', next, 'push')
}
/** Where a question is answered, before the comment's press that ends its label. */
const ANSWER = 'input:not([disabled]):not([tabindex="-1"]), textarea:not([disabled])'
const CONTROL = 'button:not([disabled]):not([tabindex="-1"]), [tabindex="0"]'
function toAnswer() {
  const block = cards[chosenKey.value]?.$el
  if (!(block instanceof HTMLElement)) return
  moveFocus(
    block.querySelector<HTMLElement>(ANSWER) ?? block.querySelector<HTMLElement>(CONTROL) ?? block,
  )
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
  asksList: boolean
  holdsAnswer: boolean
  refusal: string
  focusOutcome: () => void
  holdsFocus: () => boolean
  sendSeen: (draft: RequestDraft, right: FocusRight, seen: number) => Promise<Outcome>
  takeFocus: () => void
}
function showRelated(entry: InputRequestEntry) {
  showNext(entry, grantFocus(), 'push')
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
  const key = requestIdentity(entry)
  const place = shown.value.findIndex((candidate) => requestIdentity(candidate) === key)
  const neighbour = place < 0 ? shown.value[0] : (shown.value[place + 1] ?? shown.value[place - 1])
  const right = grantFocus()
  emit('dismiss', entry)
  if (neighbour) {
    showNext(neighbour, right, 'replace')
    return
  }
  emit('choose', null, 'replace')
  await nextTick()
  emit('empty')
}
/** Whether the keyboard is inside this question, which the list must not take away. */
function holdsFocus(entry: InputRequestEntry) {
  return cards[requestIdentity(entry)]?.holdsFocus() ?? false
}
const movesUnderReader = useUnderReader(index)
/** Whether putting this question aside now would move something from under the reader. */
function holdsReader(entry: InputRequestEntry) {
  return movesUnderReader(rowOf(requestIdentity(entry)))
}
/** Folded until opened, and then open as the person left it while more is put aside. */
const answeredOpen = defineModel<boolean>('answeredOpen', { default: false })
/** What an opened fold says while it holds no card: that it is read, failed, or is empty. */
const { shown: dayShown } = useLoadingPresence(
  () => answeredOpen.value && props.answeredRead === 'unread',
)
const dayText = computed(() => {
  if (props.answeredRead === 'failed') return t('requests.hub.answeredFailed')
  if (props.answeredRead === 'unread') return dayShown.value ? t('platform.states.loading') : ''
  return shownAnswered.value.length ? '' : t('requests.hub.answeredNone')
})
/** The answer on show, whose latest version is read again before it can be changed. */
const answerShown = computed(() =>
  readerShown.value && props.chosen?.request.status === 'answered' ? chosenKey.value : '',
)
function seesAnswer(entry: InputRequestEntry) {
  return requestIdentity(entry) === answerShown.value
}
// One put on show: an answer that lands on the question shown has just been read.
watch([chosenKey, readerShown], () => {
  if (answerShown.value) emit('refresh')
})
function draftFor(entry: InputRequestEntry) {
  return props.drafts[requestIdentity(entry)] ?? EMPTY_DRAFT
}
/** The blocks that wait in the tab shown, as the records of their kinds. */
const waitingRecords = computed(() => shownWaiting.value.map((entry) => recordOver(entry)))
const recordDraft = (record: QuestionRecord) => draftFor(record.entry)
// The number stands on the tab. A line repeating it held the first question lower down, so it
// is said only to a screen reader, which hears it change.
/** Absent once the list is read: a false one is still a state a reader hears. */
const busyMark = computed(() => props.loading || undefined)
const onShow = (key: string) => key === chosenKey.value
const announcedOnly = computed(() => waiting.value > 0 && !props.failed && !firstHeld.value)
const statusText = computed(() => {
  if (firstHeld.value) return firstShown.value ? t('platform.states.loading') : ''
  if (props.failed) return t(drafted.value ? 'requests.error' : 'requests.errorBare')
  const count = waiting.value
  if (!count && !inPlace.value.length) return ''
  if (incomplete.value) return t('requests.countIncomplete', { count })
  if (!count) return t('requests.noneWaiting')
  return t('requests.count', { count })
})
const review = ref<InstanceType<typeof RequestRecommendedAll> | null>(null)
/** It opens over the list, so a question standing in the list's turn gives way to it. */
const menuEntries = computed(() =>
  (review.value?.entries ?? []).map((entry) =>
    entry.kind === 'action'
      ? {
          ...entry,
          select: async () => {
            if (!listShown.value) {
              emit('choose', null, 'push')
              await until(listShown).toBe(true)
            }
            entry.select()
          },
        }
      : entry,
  ),
)
const cardOf = (record: QuestionRecord) => cards[requestIdentity(record.entry)]
const held = (record: QuestionRecord) => cardOf(record)?.holdsAnswer ?? true
const asksList = (record: QuestionRecord) => cardOf(record)?.asksList ?? false
const refusalOf = (record: QuestionRecord) => cardOf(record)?.refusal ?? ''
/**
 * One block accepted as filled, written by its own record as it was reviewed. A form holds what
 * goes, so a write that fails keeps it; a kind's buttons say the proposal whatever came of it.
 */
async function sendFilled({ approved, draft, record }: RecommendedAnswer): Promise<Outcome> {
  if (held(record)) return 'held'
  const { request } = record.entry
  if (!approved) emit('draft', requestIdentity(record.entry), draft)
  return (await cardOf(record)?.sendSeen(draft, NO_FOCUS_RIGHT, request.revision)) ?? 'held'
}
/** What stands on this question's form that is not sent, as its row says it. */
const draftedKeys = computed(
  () =>
    new Set(
      all.value
        .filter((entry) => holdsDraft(entry.request, props.drafts[requestIdentity(entry)]))
        .map((entry) => requestIdentity(entry)),
    ),
)
/** An answer has landed: the next open question comes on show, or how this one ended is read. */
async function updated(entry: InputRequestEntry, right: FocusRight, reread: boolean) {
  // The last answer but one ends the way one at a time, and is read as the others were.
  const single = sequenceActive.value
  emit('updated', entry)
  const key = requestIdentity(entry)
  const { action, answer_version: version, status, warnings } = entry.request
  if (key !== chosenKey.value || !cards[key]?.holdsFocus()) return
  // A form still open keeps the keyboard.
  if (status === 'pending' || props.drafts[key]?.changing != null) return
  const toRead = reread || version > 1 || Boolean(warnings?.length) || action?.outcome === 'dropped'
  let stands = false
  right.take(() => (stands = true))
  if (single || !stands) return
  await nextTick()
  const next = toRead ? undefined : after(entry)
  if (next) showNext(next, right, 'replace')
  else right.take(() => cards[key]?.focusOutcome())
}
defineExpose({
  expectRefresh,
  holdsFocus,
  holdsReader,
  kindOptions,
  menuEntries,
  multiple,
  seesAnswer,
  sequenceActive,
  toAnswer,
  go,
  way: computed(() => ({
    at: at.value,
    left: props.waiting.has(chosenKey.value) ? null : shownWaiting.value.length,
    total: queue.value.length,
  })),
})
</script>

<template>
  <div
    class="request-list"
    :aria-busy="busyMark"
  >
    <!-- Stands from the start of the first read, so the wait's word, written into its
         status line only once the wait is shown, is announced. -->
    <div
      v-if="statusText || firstHeld || waiting"
      class="request-toolbar"
      :class="{ 'visually-hidden': announcedOnly }"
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
    </div>
    <!-- What the first read found is held back while its wait is shown. -->
    <template v-if="!firstHeld">
      <RequestListNotes :result="result" />
      <div
        class="request-split"
        :class="{ 'is-one': !listShown || !readerShown }"
      >
        <div
          v-show="listShown"
          ref="index"
          class="request-pane"
        >
          <RequestRecommendedAll
            v-if="recommendAll && !sequenceActive"
            ref="review"
            :scope="recommendedScope"
            :draft-of="recordDraft"
            :records="waitingRecords"
            :held="held"
            :asks-list="asksList"
            :refusal-of="refusalOf"
            :send="sendFilled"
          />
          <slot name="sessions" />
          <DataEmptyState
            v-if="empty && inTurn"
            :title="emptyLabel"
            compact
          />
          <RequestIndex
            v-if="shown.length"
            ref="rows"
            :chosen="chosenKey"
            :drafted="draftedKeys"
            :entries="shown"
            :label="t('requests.hub.questions')"
            :waiting="props.waiting"
            @choose="choose"
          />
          <VDisclosure
            v-if="result"
            ref="answeredFold"
            v-model:open="answeredOpen"
          >
            <template #summary>{{ answeredLabel }}</template>
            <p
              v-if="dayText"
              class="request-status"
              role="status"
            >
              {{ dayText }}
            </p>
            <RequestIndex
              v-if="answeredOpen && shownAnswered.length"
              ref="answeredRows"
              :chosen="chosenKey"
              :drafted="draftedKeys"
              :entries="shownAnswered"
              :label="answeredLabel"
              :waiting="props.waiting"
              @choose="choose"
            />
          </VDisclosure>
        </div>
        <div
          v-show="readerShown"
          ref="reader"
          class="request-pane request-reader"
          data-hint-walk
        >
          <p
            v-if="seeking"
            class="request-status"
            role="status"
          >
            {{ seekingText }}
          </p>
          <DataEmptyState
            v-else-if="readerShown && !chosen && !shownWaiting.length && result && !failed"
            :title="emptyLabel"
            compact
          />
          <div class="request-desk">
            <div class="request-question">
              <RequestCard
                v-for="{ entry, key } in standing"
                :key="key"
                :ref="(card) => (cards[key] = card as CardHandle | null)"
                :shown="onShow(key)"
                :answer-read="answerReads?.[key]"
                :sequence="sequenceActive"
                :entry="entry"
                :draft="draftFor(entry)"
                :kind="recordOf(entry).kind"
                :answers="answersOf(entry)"
                standalone
                @update:draft="emit('draft', key, $event)"
                @updated="updated"
                @dismiss="dismiss"
                @select="emit('select', $event)"
              >
                <template #subject="{ disabled, wait }">
                  <RequestKindSubject
                    :entry="entry"
                    :kind="recordOf(entry).kind"
                    :related="relatedQuestions(entry)"
                    :partial="incomplete || failed"
                    :disabled="disabled"
                    :draft="draftFor(entry)"
                    @condition="emit('select', { ...entry.target, step: $event })"
                    @question="showRelated"
                    @wait="wait"
                    @update:draft="emit('draft', key, $event)"
                  />
                </template>
              </RequestCard>
            </div>
            <RequestItemContext
              v-if="chosen"
              :key="targetIdentity(chosen.target)"
              :entry="chosen"
              :kind="recordOf(chosen).kind"
              @condition="emit('select', { ...chosen.target, step: $event })"
            />
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.request-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-block-size: 0;
}

/* The list keeps to its column and the question takes the rest; each scrolls by itself, so
   neither loses its place to the other. */
.request-split {
  display: grid;
  flex: 1;
  grid-template-rows: minmax(0, 1fr);
  grid-template-columns: clamp(16rem, 28%, 20rem) minmax(0, 1fr);
  gap: var(--space-4);
  min-block-size: 0;

  &.is-one {
    grid-template-columns: minmax(0, 1fr);
  }
}

.request-pane {
  /* What sticks at an edge of a pane stands at the pane's own edge: the inset for a focus ring
     let the text show under it. */
  --size-stuck-bottom: calc(-1 * var(--space-2));

  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  align-content: start;
  min-width: 0;
  padding-block: var(--space-2);

  /* The insets leave a focus ring its room and end the words where they would with no scrollbar:
     its room is paid for out of the section's inset, so that one arriving moves nothing. */
  padding-inline: var(--space-2) calc(var(--space-dialog-inset) - var(--size-scrollbar));
  margin-inline: calc(-1 * var(--space-2)) calc(-1 * var(--space-dialog-inset));
  overflow: hidden auto;
  scrollbar-gutter: stable;

  .request-split:not(.is-one) > &:first-child {
    padding-inline-end: var(--space-2);
    margin-inline-end: calc(-1 * var(--space-2));
  }
}

/* So does what sticks at the top of the question. */
.request-reader {
  --size-stuck-top: calc(-1 * var(--space-2));

  container-type: inline-size;
}

/* The question keeps a line that reads, and what its task has come to stands beside it. */
.request-desk {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  align-items: start;

  @container (width >= 48rem) {
    grid-template-columns: minmax(0, 46rem) minmax(16rem, 1fr);
  }
}

.request-question {
  min-width: 0;
  container-type: inline-size;
}

/* How the reading stands, over the list and over what the day's answers hold. */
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
  font: var(--font-detail);
}

.request-error {
  color: var(--color-danger);
}
</style>
