<script setup lang="ts">
/**
 * One question of a card with what answers it: the widget that answers it (`RequestCard`), and
 * under it, only while there is something to hold, its replies and the form of a new one.
 *
 * The thread that holds it owns its draft, its replies and its place: among the comments, or, for
 * the question of a review, at the head of the card.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import InspectorThreadFlags from '@/widgets/work-item-inspector/components/InspectorThreadFlags.vue'
import InspectorThreadReplies from '@/widgets/work-item-inspector/components/InspectorThreadReplies.vue'
import type { ThreadRow } from '@/widgets/work-item-inspector/utils/threadRows.ts'
import { replyAnchor } from '@/widgets/work-item-inspector/utils/useThreadForms.ts'

import RequestCard from '@/features/input-requests/components/RequestCard.vue'
import RequestKindSubject from '@/features/input-requests/components/RequestKindSubject.vue'
import type { AnswerRead } from '@/features/input-requests/composables/useInputRequests.ts'
import type { QuestionRecord } from '@/features/input-requests/utils/questionRecord.ts'
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import EntryAction from '@/shared/ui/EntryAction.vue'

const props = defineProps<{
  answers: QuestionRecord['answers']
  busy: boolean
  draft: RequestDraft
  /** What is said of its replies: one came in, or a draft was set aside. */
  flags: string[]
  item: WorkItem
  kind: QuestionRecord['kind']
  /** Its replies, or the form of one, stand under it. */
  open: boolean
  row: Extract<ThreadRow, { kind: 'question' }>
  suggest: InstanceType<typeof RequestCard>['$props']['suggest']
  writable: boolean
  answerRead?: AnswerRead
  partial?: boolean
  related?: readonly InputRequestEntry[]
  when: (value: string | null) => string
}>()
const emit = defineEmits<{
  'answered': [entry: InputRequestEntry]
  'condition': [id: string]
  'question': [entry: InputRequestEntry]
  'refresh': []
  'reply': [event: MouseEvent]
  'update:draft': [draft: RequestDraft]
}>()
const { t } = useI18n()
const card = ref<InstanceType<typeof RequestCard> | null>(null)
const uploading = computed(() => card.value?.uploading ?? false)
const parent = computed(() => ({ reply_to_request: props.row.entry.request.request_id }))
const tail = computed(() => props.open || props.row.replies.length > 0 || props.flags.length > 0)
defineExpose({ reveal: () => card.value?.reveal(), uploading })
</script>

<template>
  <div
    :id="row.key"
    class="thread-question"
  >
    <RequestCard
      ref="card"
      :data-thread="row.key"
      :entry="row.entry"
      :answer-read="answerRead"
      :kind="kind"
      :answers="answers"
      :draft="draft"
      :item-closed="!item.open"
      :suggest="suggest"
      @update:draft="emit('update:draft', $event)"
      @updated="emit('answered', $event)"
    >
      <template #subject="{ disabled, wait }">
        <RequestKindSubject
          :entry="row.entry"
          :source-item="item"
          :kind="kind"
          :related="related"
          :partial="partial"
          :disabled="disabled"
          :draft="draft"
          @condition="emit('condition', $event)"
          @question="emit('question', $event)"
          @wait="wait"
          @update:draft="emit('update:draft', $event)"
        />
      </template>
      <template
        v-if="writable"
        #actions
      >
        <EntryAction
          :id="replyAnchor(row.key)"
          icon="reply"
          :disabled="busy"
          :label="t('threads.reply')"
          @click="emit('reply', $event)"
        />
      </template>
    </RequestCard>
    <div
      v-if="tail"
      class="thread-tail"
    >
      <InspectorThreadFlags :flags="flags" />
      <InspectorThreadReplies
        :busy="busy"
        :item="item"
        :parent="parent"
        :replies="row.replies"
        :suggest="suggest"
        :thread-key="row.key"
        :when="when"
        :writable="writable"
        @refresh="emit('refresh')"
      />
    </div>
  </div>
</template>

<style scoped>
/* The widget is its own sheet, here and in the list of everything waiting. */
.thread-question {
  display: grid;
  gap: var(--space-half);
  min-width: 0;
}

/* What hangs under a question reads as the same sheet going on: its ground, and only the
   hairline of a gap between them. */
.thread-tail {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-2) var(--space-3);
  background: var(--color-surface-sheet);
  border-radius: var(--radius-card);
}

/* A forced palette clears the sheets, and with them where a thread ends. */
@media (forced-colors: active) {
  .thread-question {
    border-radius: var(--radius-card);
    outline: 1px solid;
    outline-offset: -1px;
  }
}
</style>
