<script setup lang="ts">
/**
 * Comments, work reports and questions on one item, and the composer for the next
 * comment.
 *
 * The composer comes first and the newest entry right under it. It used to sit
 * after every entry ever written, oldest first, so writing a comment on a busy
 * item began with scrolling past all of them, and the latest report — the one a
 * reader came for — was the last thing on the page. The thread itself is
 * `InspectorThread`, which takes the questions as a list and stands them among the
 * comments, so a read of them that failed is said here: not knowing is not none.
 *
 * The heading counts what the list holds, one for each entry standing at its top level: a
 * question is one, a reply is part of the entry it answers, and the question of a review that
 * stands at the head of the card is none. It is a bare number, as every
 * section of the card counts.
 *
 * A person writes comments here, in the shared markdown editor. Work reports are
 * how agents write, through their tools, and the thread shows them. The form
 * used to offer a report as a second kind of entry, and nobody at the keyboard
 * wanted one: the one report a person writes is the outcome a closing move asks
 * for, so `askOutcome`, which only that refusal reaches, puts
 * `InspectorOutcomeForm` where the composer stands until it is answered.
 *
 * What is written in that form is text nobody has anywhere else, so only sending it
 * or answering the question before leaving lets it go. A step back to the comment
 * keeps it, and the comment then offers the way back to it, so that the question
 * never asks about something the reader cannot find.
 */
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import InspectorOutcomeForm from '@/widgets/work-item-inspector/components/InspectorOutcomeForm.vue'
import InspectorThread from '@/widgets/work-item-inspector/components/InspectorThread.vue'
import { anchorState } from '@/widgets/work-item-inspector/utils/checklistAnchor.ts'
import { threadGroups } from '@/widgets/work-item-inspector/utils/threadRows.ts'
import { useCardDraft } from '@/widgets/work-item-inspector/utils/useCardDraft.ts'
import { useDraftSource } from '@/widgets/work-item-inspector/utils/useDraftGuard.ts'
import { useInspectorMutation } from '@/widgets/work-item-inspector/utils/useInspectorMutation.ts'
import type { StateMove } from '@/widgets/work-item-inspector/utils/useInspectorWrites.ts'
import { useOutcomeDraft } from '@/widgets/work-item-inspector/utils/useOutcomeDraft.ts'

import type { AnswerRead } from '@/features/input-requests/composables/useInputRequests.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import {
  commentWorkItem,
  publishWorkItemReport,
  selectWorkItemSummary,
} from '@/shared/api/planningApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { focusOnNothing } from '@/shared/lib/focusRight.ts'
import { useCommentMentions } from '@/shared/lib/mentionSuggest.ts'
import { walkFocus } from '@/shared/lib/moveFocus.ts'
import { itemPlaceLink } from '@/shared/lib/sentPlace.ts'
import { overLimit, TEXT_LIMITS } from '@/shared/lib/textLimit.ts'
import { quoted as quotedText } from '@/shared/lib/textPlace.ts'
import { usePlanningIntent } from '@/shared/lib/usePlanningIntent.ts'
import { provideEditorUploads } from '@/shared/ui/editorUploads.ts'
import MarkdownEditor from '@/shared/ui/MarkdownEditor.vue'
import RichText from '@/shared/ui/RichText.vue'
import SectionHeader from '@/shared/ui/SectionHeader.vue'
import type { SelectedText } from '@/shared/ui/SelectionActions.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = withDefaults(
  defineProps<{
    item: WorkItem
    writable: boolean
    answerReads?: Readonly<Record<string, AnswerRead>>
    /** The question that stands at the head of the card, and where that is. */
    lead?: InstanceType<typeof InspectorThread>['$props']['lead']
    questions?: readonly InputRequestEntry[]
    /** There are more than one read brings, so some that have ended are not here. */
    questionsCut?: boolean
    /** The questions could not be read, or not all of them. */
    questionsUnread?: boolean
    /** Reads the card again after a write, done once what it shows is the write's. */
    reread: () => Promise<unknown>
  }>(),
  { lead: null, questions: () => [], questionsCut: false, questionsUnread: false },
)
const emit = defineEmits<{
  'answered': [entry: InputRequestEntry]
  'read-questions': []
  'refresh': []
  'resume': [move: StateMove]
}>()
const { t } = useI18n()
const note = ref('')
const previewing = ref(false)
const anchor = ref<{ id: string; text: string } | null>(null)
const composer = ref<HTMLFormElement | null>(null)
const editor = ref<InstanceType<typeof MarkdownEditor> | null>(null)
/** The move waiting on an outcome, while the outcome form stands in the composer's place. */
const closing = ref<StateMove | null>(null)
/** The move an unsent outcome was written for, once the form has made way for the comment. */
const held = ref<StateMove | null>(null)
const itemId = () => props.item.work_item_id
const outcome = useOutcomeDraft(itemId, {
  move: () => closing.value ?? held.value,
  held(move) {
    closing.value = null
    held.value = move
  },
})
/**
 * The form's move, while it still waits on an outcome. This reads the item as it stands
 * and not the way the form came to be open: a report made the outcome here, or an agent
 * elsewhere, may have closed the item or given it an outcome, and then the move is over
 * or no longer needs this form, which has nothing left to promise. A write reads it when
 * it is pressed, because that is what the button said it would do, and a read landing
 * before the write's answer already shows the outcome the write just saved.
 */
const waitingMove = computed(() => {
  const move = closing.value
  const { open, state, summary } = props.item
  return !move || move.key === state?.key || !open || summary ? null : move
})
const outcomeForm = ref<InstanceType<typeof InspectorOutcomeForm> | null>(null)
const thread = ref<InstanceType<typeof InspectorThread> | null>(null)
const headingCount = computed(() => {
  const here = props.questions.filter(({ request }) => request.request_id !== props.lead?.id)
  return threadGroups(props.item.comments, here).length || ''
})

/** The `@` list of every field here, and the tasks the comment tells when it is sent. */
const mentions = useCommentMentions(props, note)
const comment = usePlanningIntent(() => props.item.work_item_id, commentWorkItem)

// A second card action temporarily locks writing. Keep the editors that own pending
// uploads mounted through the lock and when switching between comment and outcome.
const uploading = provideEditorUploads()
const outcomeUploading = computed(() => outcomeForm.value?.uploading === true)
const showingComment = computed(() => props.writable && !closing.value)
const showingOutcome = computed(() => props.writable && Boolean(closing.value))
// If the upload fails while hidden, its editor still owns the reason on return.
const finishingComment = ref(false)
watch(showingComment, (visible) => {
  finishingComment.value = !visible && uploading.value
})
useDraftSource('comment', () => uploading.value)
useCardDraft('comment', itemId, {
  dirty: () => Boolean(note.value.trim()),
  fields: () => ({
    text: note.value,
    ...(anchor.value ? { step: anchor.value.id, stepText: anchor.value.text } : {}),
    // Sent with no answer yet: what comes back is checked before anything is sent again.
    ...(comment.token('') ? { intent: comment.token('') } : {}),
  }),
  restore(kept) {
    note.value = kept.text ?? ''
    previewing.value = false
    anchor.value = kept.step ? { id: kept.step, text: kept.stepText ?? '' } : null
    if (kept.text && kept.intent) comment.restore('', kept.intent)
  },
})
useDraftSource('outcome', () => outcomeUploading.value)

async function revealComposer(identity: string) {
  await nextTick()
  if (props.item.work_item_id !== identity || !props.writable) return
  walkFocus(composer.value)
}
async function discussStep(stepId: string) {
  if (!props.writable || pending.value || uploading.value || recovering.value) return
  const step = props.item.checklist.find((entry) => entry.id === stepId)
  if (!step) return
  anchor.value = { id: step.id, text: step.text }
  stepAside()
  await revealComposer(props.item.work_item_id)
}
/** The outcome a refused closing move needs, written here and then carried on. */
async function askOutcome(move: StateMove) {
  if (!props.writable || pending.value) return
  closing.value = move
  held.value = null
  const identity = props.item.work_item_id
  await nextTick()
  if (props.item.work_item_id === identity) outcomeForm.value?.reveal()
}
/** The form makes way for the comment, and what is written in it stays, if anything is. */
function stepAside() {
  if (outcome.written() || outcomeUploading.value) held.value = closing.value ?? held.value
  closing.value = null
}
function backToComment() {
  stepAside()
  void revealComposer(props.item.work_item_id)
}
function resumeOutcome() {
  if (held.value) void askOutcome(held.value)
}
/** How the step this comment is about stands now, which the quote and its hint say. */
const anchorStanding = computed(() =>
  anchor.value ? anchorState(props.item, anchor.value.id, anchor.value.text) : 'current',
)
const anchorLabel = computed(() =>
  anchorStanding.value === 'current'
    ? t('checklistComment.linked')
    : t(`checklistComment.${anchorStanding.value}`),
)
const anchorHint = computed(() =>
  anchorStanding.value === 'current' ? '' : t(`checklistComment.${anchorStanding.value}Hint`),
)
const { pending, error, submit, clearError } = useInspectorMutation(
  () => props.item.work_item_id,
  () => props.reread(),
)
const recovering = computed(() => Boolean(comment.status()))
const commentError = computed(() => comment.message() || error.value)
const submitLabel = computed(() => comment.label() || t('workItem.noteSend'))
const canSend = computed(
  () =>
    !uploading.value &&
    Boolean(note.value.trim()) &&
    !overLimit(note.value, TEXT_LIMITS.comment) &&
    comment.status() !== 'changed',
)
function editComment() {
  comment.edit()
  clearError()
  void revealComposer(props.item.work_item_id)
}
function publish() {
  if (!showingComment.value || !canSend.value) return
  const id = props.item.work_item_id
  const target = anchor.value?.id
  void submit(
    () =>
      comment.submit({
        id,
        body: note.value,
        ...(target ? { checklist_item_id: target } : {}),
        ...mentions.told(),
      }),
    () => {
      note.value = ''
      anchor.value = null
      previewing.value = false
    },
  )
}
/**
 * A write that takes away the control holding focus leaves focus on the page. It comes
 * to the comment standing there now, once that stands: a move carried on keeps the card
 * unwritable, and the comment away, until it is through. The comment is shown as it takes
 * the focus by the nearest edge: a report made the outcome can stand far down the thread, and a
 * focus that scrolled nothing left the comment above the window or under the card's tabs.
 */
let focusOwed = false
function payFocus() {
  if (!focusOwed || !composer.value) return
  focusOwed = false
  if (focusOnNothing()) walkFocus(composer.value)
}
watch(composer, payFocus, { flush: 'post' })
function oweFocus() {
  focusOwed = true
  void nextTick(payFocus)
}
/** The text is sent, so it is done with, and the move it was written for goes on. */
function outcomeSent(move: StateMove | null) {
  closing.value = null
  held.value = null
  outcome.clear()
  oweFocus()
  if (move) emit('resume', move)
}
/** A report made the outcome answers the form's question and leaves what is written in it. */
function reportSelected(move: StateMove | null) {
  stepAside()
  oweFocus()
  if (move) emit('resume', move)
}
function publishOutcome() {
  if (!showingOutcome.value || outcomeUploading.value) return
  const move = waitingMove.value
  void submit(
    () =>
      publishWorkItemReport({
        id: props.item.work_item_id,
        ...outcome.report(),
        make_current: true,
        expected_revision: props.item.revision,
      }),
    ({ revision }) => outcomeSent(move && { ...move, expected_revision: revision }),
  )
}
function select(commentId: number) {
  if (!props.writable) return
  const move = waitingMove.value
  void submit(
    () =>
      selectWorkItemSummary({
        id: props.item.work_item_id,
        comment_id: commentId,
        expected_revision: props.item.revision,
      }),
    ({ revision }) => reportSelected(move && { ...move, expected_revision: revision }),
  )
}
/**
 * A passage selected in the card, quoted with the link to it: one of a comment into the reply to
 * that comment, one of the description into the next comment.
 */
async function quote({ key, place, text }: SelectedText) {
  const words = quotedText(text, itemPlaceLink(key, place, '', t))
  const comment = /#comment-(\d+)$/u.exec(key)
  if (comment) {
    thread.value?.quoteReply(Number(comment[1]), words)
    return
  }
  if (!props.writable || pending.value || recovering.value) return
  stepAside()
  previewing.value = false
  const written = note.value.trimEnd()
  note.value = written ? `${written}\n\n${words}` : words
  await nextTick()
  editor.value?.takeFocus()
}
function revealQuestion(id?: string) {
  thread.value?.revealQuestion(id)
}
defineExpose({ askOutcome, discussStep, quote, revealQuestion })
</script>

<template>
  <section class="discussion">
    <SectionHeader
      :title="t('workItem.discussion')"
      :count="headingCount"
    />
    <slot name="executor" />
    <InspectorOutcomeForm
      v-if="closing || held"
      v-show="showingOutcome"
      ref="outcomeForm"
      v-model="outcome.text.value"
      :closing="waitingMove?.name ?? null"
      :error="error"
      :pending="pending"
      :suggest="mentions.suggest"
      @back="backToComment"
      @chose="outcome.chose"
      @refresh="emit('refresh')"
      @submit="publishOutcome"
    />
    <form
      v-if="showingComment || finishingComment"
      v-show="showingComment"
      ref="composer"
      class="discussion-form"
      tabindex="-1"
      :aria-label="t('checklistComment.composer')"
      @submit.prevent="publish"
    >
      <VButton
        v-if="held"
        class="held-outcome"
        variant="ghost"
        size="inline"
        :disabled="pending"
        @click="resumeOutcome"
        >{{ t('workItem.closing.resume') }}</VButton
      >
      <div
        v-if="anchor"
        class="step-context"
      >
        <div class="step-head">
          <strong class="step-label">{{ anchorLabel }}</strong>
          <VButton
            v-tooltip.name="t('checklistComment.remove')"
            variant="ghost"
            size="inline"
            :aria-label="t('checklistComment.remove')"
            :disabled="pending || recovering"
            icon
            reach
            @click="anchor = null"
          >
            <VIcon name="close" />
          </VButton>
        </div>
        <blockquote class="step-quote">
          <RichText
            class="discussion-body"
            :source="anchor.text"
          />
        </blockquote>
        <p
          v-if="anchorHint"
          class="discussion-empty"
        >
          {{ anchorHint }}
        </p>
      </div>
      <MarkdownEditor
        ref="editor"
        v-model="note"
        v-model:preview="previewing"
        :label="t('workItem.comment')"
        :placeholder="t('checklistComment.composer')"
        :suggest="mentions.suggest"
        :rows="5"
        :maxlength="TEXT_LIMITS.comment"
        :disabled="pending || recovering"
        :error="commentError"
        hide-label
        @chose="mentions.chose"
        @submit="publish"
      >
        <template #actions>
          <VButton
            v-if="error && !recovering"
            :disabled="pending"
            @click="emit('refresh')"
            >{{ t('workItem.refreshDraft') }}</VButton
          >
          <VButton
            type="submit"
            variant="primary"
            :disabled="pending || !canSend"
            >{{ submitLabel }}</VButton
          >
          <VButton
            v-if="recovering"
            :disabled="pending"
            @click="editComment"
            >{{ t('workItem.intent.edit') }}</VButton
          >
        </template>
      </MarkdownEditor>
    </form>
    <p
      v-if="questionsCut"
      class="questions-unread"
      role="status"
    >
      {{ t('requests.cut') }}
    </p>
    <p
      v-if="questionsUnread"
      class="questions-unread"
      role="status"
    >
      {{ t('requests.errorBare') }}
      <VButton
        variant="ghost"
        size="inline"
        @click="emit('read-questions')"
        >{{ t('requests.refresh') }}</VButton
      >
    </p>
    <InspectorThread
      ref="thread"
      :item="item"
      :lead="lead"
      :pending="pending"
      :questions="questions"
      :answer-reads="answerReads"
      :reread="reread"
      :suggest="mentions.suggest"
      :writable="writable"
      @answered="emit('answered', $event)"
      @refresh="emit('refresh')"
      @select="select"
    />
  </section>
</template>

<style scoped>
.discussion {
  display: grid;
  gap: var(--space-heading-content);
}

.discussion-body {
  font: var(--font-reading);
}

.discussion-empty {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.discussion-form {
  display: grid;
  gap: var(--space-3);
}

.questions-unread {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.held-outcome {
  justify-self: start;
}

.step-context {
  display: grid;
  gap: var(--space-1);
}

.step-head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
  justify-content: space-between;
  align-items: center;
}

.step-label {
  font: var(--font-label);
}

.step-quote {
  padding-inline-start: var(--space-set-in);
  margin: 0;
  border-inline-start: 1px solid var(--color-rule-strong);
  color: var(--color-text-muted);
}
</style>
