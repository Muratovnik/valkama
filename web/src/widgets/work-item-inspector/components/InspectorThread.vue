<script setup lang="ts">
/**
 * The threads of an item: its questions, comments and work reports with what answers them,
 * in the order `threadRows` gives them, with what still waits for an answer on top.
 *
 * Every comment is the text its author wrote, drawn as markdown, and held to a
 * few lines until expanded — a report included, which used to be printed in
 * full and was the wall of text a long thread was made of. A comment written
 * on a checklist step quotes the step as it stood, and says when the step has
 * changed or gone since.
 *
 * A question is the widget that answers it (`InspectorQuestionThread`), which reads as a comment
 * here, and the question of a review stands at the head of the card instead (`lead`), drawn from
 * here all the same, since its draft and its replies are kept with the others'; a list an agent put under its comment stands in that comment (`CommentList`). What is
 * selected or written in either lives here, for as long as the card is open, and is a draft:
 * leaving asks first. A note still written when its question closed some
 * other way stays one, because it is the only copy of what was written.
 *
 * A thread takes its place when it is first seen here and keeps it for as long as the card
 * is open, so a reply arriving moves nothing. The thread says «New reply» instead.
 *
 * A question folding lifts all that stands below it, a report's Make task outcome among it,
 * so a stray press reaches nothing anywhere in the thread.
 *
 * Replying is the one icon on the head of an entry, on a question as on a comment. What it
 * opens stands under the replies of the thread; the sheet under a question exists only while
 * it has something to hold.
 *
 * Each record of another item's text naming this one stands among the threads by its time as
 * a quiet line (`InspectorMentionLine`). The heading counts only threads.
 * Older records than the read brings are said in one line under the list.
 */
import { computed, ref, shallowReactive, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import InspectorCommentThread from '@/widgets/work-item-inspector/components/InspectorCommentThread.vue'
import InspectorMentionLine from '@/widgets/work-item-inspector/components/InspectorMentionLine.vue'
import InspectorQuestionThread from '@/widgets/work-item-inspector/components/InspectorQuestionThread.vue'
import InspectorThreadReplies from '@/widgets/work-item-inspector/components/InspectorThreadReplies.vue'
import ReviewUnfinished from '@/widgets/work-item-inspector/components/ReviewUnfinished.vue'
import { mentionLines, olderMentions } from '@/widgets/work-item-inspector/utils/mentionLines.ts'
import {
  amongThreads,
  hasNewReply,
  keepThreadPlaces,
  parentOf,
  threadGroups,
  threadRows,
} from '@/widgets/work-item-inspector/utils/threadRows.ts'
import type { ThreadPlace, ThreadRow } from '@/widgets/work-item-inspector/utils/threadRows.ts'
import { useAnswerDrafts } from '@/widgets/work-item-inspector/utils/useAnswerDrafts.ts'
import { useDraftSource } from '@/widgets/work-item-inspector/utils/useDraftGuard.ts'
import {
  provideThreadForms,
  useThreadForms,
} from '@/widgets/work-item-inspector/utils/useThreadForms.ts'

import CommentList from '@/features/input-requests/components/CommentList.vue'
import type RequestCard from '@/features/input-requests/components/RequestCard.vue'
import type { AnswerRead } from '@/features/input-requests/composables/useInputRequests.ts'
import { useQuestionRecords } from '@/features/input-requests/composables/useQuestionRecords.ts'
import { isCommentList, requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import { stopStrayPresses } from '@/shared/ui/strayPress.ts'

const props = defineProps<{
  item: WorkItem
  pending: boolean
  questions: readonly InputRequestEntry[]
  suggest: InstanceType<typeof RequestCard>['$props']['suggest']
  writable: boolean
  answerReads?: Readonly<Record<string, AnswerRead>>
  /** The question that stands at the head of the card instead of here, and where that is. */
  lead?: { id: string; place: HTMLElement } | null
  /** Reads the card again after a write, done once what it shows is the write's. */
  reread: () => Promise<unknown>
}>()
const emit = defineEmits<{
  answered: [entry: InputRequestEntry]
  refresh: []
  select: [commentId: number]
}>()
type QuestionRow = Extract<ThreadRow, { kind: 'question' }>
const { t } = useI18n()
const moment = useMoment()

const thread = ref<HTMLElement | null>(null)
watch(thread, stopStrayPresses, { flush: 'post' })

const { draftFor, keepDraft } = useAnswerDrafts(
  () => props.item.work_item_id,
  () => props.questions,
)
const { recordOf, answersOf } = useQuestionRecords(() => props.questions, draftFor)
const forms = useThreadForms(
  () => props.item.work_item_id,
  () => props.reread(),
)
provideThreadForms(forms)
const { hasDraft: holdsWords, isOpen, busy: writing, settleFocus, show } = forms
const busy = computed(() => props.pending || writing.value)

/** What has waited while this card is open, which stays where it stood once answered. */
const kept = ref(new Set<string>())
watch(
  () => props.questions,
  (entries) => {
    for (const entry of entries)
      if (entry.request.status === 'pending' && !isCommentList(entry))
        kept.value.add(entry.request.request_id)
  },
  { immediate: true },
)
const groups = computed(() => threadGroups(props.item.comments, props.questions, props.item.events))
const places = shallowRef<ReadonlyMap<string, ThreadPlace>>(new Map())
watch(
  [() => props.item.work_item_id, groups] as const,
  ([identity, rows], before) => {
    places.value = keepThreadPlaces(rows, identity === before?.[0] ? places.value : new Map())
  },
  { immediate: true },
)
const rows = computed(() => threadRows(groups.value, kept.value, places.value))
const leadRow = computed(() =>
  rows.value.find(
    (row): row is QuestionRow =>
      row.kind === 'question' && row.entry.request.request_id === props.lead?.id,
  ),
)
/** The questions that wait beside the one at the head: its answers name them (`ReviewUnfinished`). */
const openBesideLead = computed(() =>
  props.questions.filter(
    (entry) =>
      entry.request.status === 'pending' &&
      entry.request.request_id !== props.lead?.id &&
      !isCommentList(entry),
  ),
)
const listed = computed(() => rows.value.filter((row) => row !== leadRow.value))
const mentions = computed(() => mentionLines(props.item.mentions ?? []))
const shown = computed(() => amongThreads(listed.value, mentions.value, kept.value, places.value))
const older = computed(() => olderMentions(props.item))
watch(rows, settleFocus, { flush: 'post' })

type CardHandle = { uploading: boolean; reveal?: () => void }
const cards = shallowReactive<Record<string, CardHandle | null>>({})
// Recovery stores only the words of a finished answer. A pending picture cannot be stashed.
useDraftSource('answer', () => Object.values(cards).some((card) => card?.uploading))
/** Only the question mark and legacy links ask for the newest waiting question. */
function revealQuestion(id?: string) {
  const first = rows.value.find(
    (row) =>
      row.kind === 'question' &&
      row.entry.request.status === 'pending' &&
      (id === undefined || row.entry.request.request_id === id),
  )
  if (first) cards[first.key]?.reveal?.()
}
function when(value: string | null) {
  return value === null ? t('workItem.unknownTime') : moment(value)
}
function fresh(row: ThreadRow) {
  return hasNewReply(row, places.value.get(row.key))
}
/** Under a question: a reply came in since it took its place, or a draft was set aside. */
function tailFlags(row: ThreadRow) {
  return [
    ...(fresh(row) ? [t('threads.newReply')] : []),
    ...(holdsWords(row.key) && !isOpen(row.key) ? [t('threads.draft')] : []),
  ]
}
/** What a question is drawn from, wherever it stands. */
function questionProps(row: QuestionRow) {
  const { entry } = row
  return {
    answerRead: props.answerReads?.[requestIdentity(entry)],
    answers: answersOf(entry),
    busy: busy.value,
    draft: draftFor(entry),
    flags: tailFlags(row),
    item: props.item,
    kind: recordOf(entry).kind,
    open: isOpen(row.key),
    row,
    suggest: props.suggest,
    when,
    writable: props.writable,
  }
}
/** A passage quoted into the reply of its thread, after whatever is already written there. */
function quoteReply(commentId: number, quote: string) {
  const row = rows.value.find(
    (one) =>
      one.kind === 'comment' &&
      (one.comment.id === commentId || one.replies.some((reply) => reply.id === commentId)),
  )
  if (row?.kind !== 'comment' || busy.value) return
  const written = forms.replies.value[row.key]?.trimEnd()
  forms.setReply(row.key, written ? `${written}\n\n${quote}` : quote)
  show(row.key, 'reply', undefined, row.comment.id === commentId ? null : commentId)
}
defineExpose({ quoteReply, revealQuestion })
</script>

<template>
  <Teleport
    v-if="leadRow"
    :to="lead?.place"
  >
    <InspectorQuestionThread
      :ref="(card) => (cards[leadRow!.key] = card as CardHandle | null)"
      v-bind="questionProps(leadRow)"
      @answered="emit('answered', $event)"
      @refresh="emit('refresh')"
      @reply="show(leadRow.key, 'reply', $event)"
      @update:draft="keepDraft(leadRow.entry, $event)"
    >
      <template #before-answers>
        <ReviewUnfinished
          :item="item"
          :questions="openBesideLead"
          @question="revealQuestion"
        />
      </template>
    </InspectorQuestionThread>
  </Teleport>
  <ol
    v-if="shown.length"
    ref="thread"
    class="thread"
    data-hint-walk
  >
    <template
      v-for="row in shown"
      :key="row.key"
    >
      <li
        v-if="row.kind === 'question'"
        class="thread-row"
      >
        <InspectorQuestionThread
          :ref="(card) => (cards[row.key] = card as CardHandle | null)"
          v-bind="questionProps(row)"
          @answered="emit('answered', $event)"
          @refresh="emit('refresh')"
          @reply="show(row.key, 'reply', $event)"
          @update:draft="keepDraft(row.entry, $event)"
        />
      </li>
      <li
        v-else-if="row.kind === 'comment'"
        class="thread-row"
      >
        <InspectorCommentThread
          :fresh="fresh(row)"
          :item="item"
          :pending="pending"
          :row="row"
          :suggest="suggest"
          :when="when"
          :writable="writable"
          @refresh="emit('refresh')"
          @select="emit('select', $event)"
        >
          <template
            v-if="row.list"
            #list
          >
            <CommentList
              :ref="(card) => (cards[row.key] = card as CardHandle | null)"
              :entry="row.list"
              :answer-read="answerReads?.[requestIdentity(row.list)]"
              :draft="draftFor(row.list)"
              :item-closed="!item.open"
              :suggest="suggest"
              @update:draft="keepDraft(row.list, $event)"
              @updated="emit('answered', $event)"
            />
          </template>
        </InspectorCommentThread>
      </li>
      <li
        v-else-if="row.kind === 'mention'"
        class="thread-row"
      >
        <InspectorMentionLine
          :item="item"
          :line="row.line"
          :when="when"
        />
      </li>
      <li
        v-else
        class="thread-row thread-tail"
      >
        <p class="thread-tail-flag">{{ t('threads.detached') }}</p>
        <InspectorThreadReplies
          :busy="busy"
          :item="item"
          :parent="parentOf(row.replies[0])"
          :replies="row.replies"
          :suggest="suggest"
          :thread-key="row.key"
          :when="when"
          :writable="writable"
          @refresh="emit('refresh')"
        />
      </li>
    </template>
  </ol>
  <DataEmptyState
    v-else
    :title="t('workItem.noDiscussion')"
    inline
  />
  <p
    v-if="older"
    class="mentions-older"
  >
    {{ t('mentions.older', older) }}
  </p>
</template>

<style scoped>
.thread {
  display: grid;
  gap: var(--space-3);
  padding: 0;
  margin: 0;
  list-style: none;
}

.thread-row {
  min-width: 0;
}

/* Replies whose root is not here stand on a sheet of their own. */
.thread-tail {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-2) var(--space-3);
  background: var(--color-surface-sheet);
  border-radius: var(--radius-card);
}

/* A forced palette clears the sheet, and with it where the thread ends. */
@media (forced-colors: active) {
  .thread-row.thread-tail {
    border-radius: var(--radius-card);
    outline: 1px solid;
    outline-offset: -1px;
  }
}

.thread-tail-flag,
.mentions-older {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
