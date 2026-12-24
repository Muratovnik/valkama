<script setup lang="ts">
/**
 * One row of the list of proposed answers: its box, the question by its task's number and title,
 * and what goes with it.
 *
 * An agent's proposal says what approving it does in the words of its button, with the number of
 * findings and the day, and what comes of it where its section does not say that for all of its
 * rows (`effect`). A change of conditions shows the change itself, since its words name none of
 * it. A choice of options says its recipient and every field sent (`RequestRecommendation`).
 *
 * The box takes the row off the list and puts it back, and nothing moves. A row that cannot go
 * any more has its box empty and out of use. Why it did not go, or cannot, stands last in the row
 * (`data-row-why`).
 */
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import RequestKindSubject from '@/features/input-requests/components/RequestKindSubject.vue'
import RequestRecommendation from '@/features/input-requests/components/RequestRecommendation.vue'
import type { ReviewRow } from '@/features/input-requests/composables/useRecommendedReview.ts'

import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'

import { failureSentence } from '@/shared/lib/failureWords.ts'
import FailureAnswer from '@/shared/ui/FailureAnswer.vue'
import RichText from '@/shared/ui/RichText.vue'

const props = defineProps<{
  /** The writes are out: no row is ticked or unticked meanwhile. */
  busy: boolean
  /** What comes of it, where its section does not say it for every row. */
  effect: string
  row: ReviewRow
  /** The one box of the list that Tab stops at. */
  stop: boolean
}>()
const emit = defineEmits<{ focused: []; tick: [on: boolean] }>()
const { t } = useI18n()
const id = useId()
const request = computed(() => props.row.answer.record.entry.request)
const note = computed(() => props.row.answer.draft.note.trim())
const tabindex = computed(() => (props.stop ? 0 : -1))
const busyMark = computed(() => props.busy || undefined)
function tick(event: Event) {
  const box = event.target as HTMLInputElement
  if (props.busy) box.checked = props.row.ticked
  else emit('tick', box.checked)
}
</script>

<template>
  <li class="request-recommended-item">
    <label class="recommended-choice">
      <input
        class="recommended-box"
        type="checkbox"
        :checked="row.ticked"
        :disabled="row.stale"
        :tabindex="tabindex"
        :aria-disabled="busyMark"
        :aria-labelledby="`${id}-name`"
        :aria-describedby="`${id}-what`"
        @change="tick"
        @focus="emit('focused')"
      />
      <span
        :id="`${id}-name`"
        class="recommended-name"
        >{{ request.reference }} · <span v-work-item-title="request.title"
      /></span>
    </label>
    <div
      :id="`${id}-what`"
      class="recommended-what"
    >
      <template v-if="row.answer.approved">
        <RequestKindSubject
          v-if="row.answer.record.kind === 'condition'"
          kind="condition"
          :entry="row.answer.record.entry"
        />
        <span>{{ row.answer.approved.word }}</span>
        <span v-if="effect">{{ effect }}</span>
        <RichText
          v-if="note"
          :source="t('requests.questionNoteSaid', { text: note })"
        />
      </template>
      <RequestRecommendation
        v-else
        :answer="row.answer"
      />
      <span
        v-if="row.why"
        class="recommended-why"
        data-row-why
        >{{ failureSentence(row.why) }}</span
      >
    </div>
    <FailureAnswer
      class="recommended-answer"
      :failure="row.why"
    />
  </li>
</template>

<style scoped>
.request-recommended-item {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 0 var(--space-2);
  min-width: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

/* A press anywhere on the name ticks, and the box stands on its first line. */
.recommended-choice {
  display: grid;
  grid-template-columns: subgrid;
  grid-column: 1 / -1;
  align-items: start;
  min-width: 0;
  padding-block: var(--space-1);
  cursor: pointer;

  &:has(:disabled) {
    cursor: default;
  }
}

.recommended-box {
  inline-size: var(--font-size-interface);
  block-size: var(--font-size-interface);
  margin: 0;
  translate: 0 calc((1lh - var(--font-size-interface)) / 2);
}

.recommended-name {
  color: var(--color-text);

  :disabled ~ & {
    color: var(--color-text-muted);
  }
}

.recommended-what {
  display: grid;
  grid-column: 2;
  min-width: 0;
}

.recommended-answer {
  grid-column: 2;
  min-width: 0;
}

.recommended-why {
  color: var(--color-danger);
}
</style>
