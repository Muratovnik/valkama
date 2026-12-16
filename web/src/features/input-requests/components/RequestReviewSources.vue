<script setup lang="ts">
/** Facts from the item and its other pending questions, beside the owner's review decision. */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useFileReview } from '@/entities/work-item/composables/useFileReview.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { useComposedText } from '@/shared/lib/useComposedText.ts'
import RichText from '@/shared/ui/RichText.vue'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = defineProps<{
  item: WorkItem
  partial: boolean
  related: readonly InputRequestEntry[]
  space?: string
}>()
const emit = defineEmits<{ condition: [id: string]; question: [entry: InputRequestEntry] }>()
const { t } = useI18n()
const composed = useComposedText()
const reading = useFileReview(
  () => props.item,
  () => props.space ?? '',
)
const warning = computed(() => (props.space ? reading.warning.value : undefined))
const threads = computed(() =>
  props.item.comments.filter(
    (comment) =>
      comment.reply_to === null &&
      comment.reply_to_request === null &&
      comment.resolution === null &&
      comment.kind === 'comment',
  ),
)
const status = (step: WorkItem['checklist'][number]) => {
  if (!step.done) return t('workItem.reviewOpen')
  if (step.by_previous_holder) return t('workItem.reviewConfirm')
  const proof = props.item.verification?.conditions[step.id]
  return proof ? t(`workItem.checkState.${proof.state}`) : t('workItem.reviewUnchecked')
}
const warningText = computed(() =>
  t(warning.value === 'changed' ? 'commits.changed' : 'commits.incomplete'),
)
const promptFor = (entry: InputRequestEntry) => composed.prompt(entry.request)
</script>

<template>
  <div class="review-sources">
    <p
      v-if="warning"
      class="section-line"
      role="status"
    >
      {{ warningText }}
    </p>
    <VDisclosure v-if="item.description">
      <template #summary>{{ t('workItem.reviewDescription') }}</template>
      <RichText :source="item.description" />
    </VDisclosure>
    <section v-if="item.checklist.length">
      <h4 class="section-line">{{ t('workItem.checklist') }}</h4>
      <ul class="section-line">
        <li
          v-for="step in item.checklist"
          :key="step.id"
        >
          <VButton
            class="review-source-link"
            variant="text"
            size="inline"
            @click="emit('condition', step.id)"
            >{{ step.text }}</VButton
          >
          <span> · {{ status(step) }}</span>
        </li>
      </ul>
    </section>
    <section v-if="related.length || partial">
      <h4 class="section-line">{{ t('workItem.reviewQuestions') }}</h4>
      <ul
        v-if="related.length"
        class="section-line"
      >
        <li
          v-for="entry in related"
          :key="entry.request.request_id"
        >
          <VButton
            class="review-source-link"
            variant="text"
            size="inline"
            @click="emit('question', entry)"
            >{{ promptFor(entry) }}</VButton
          >
        </li>
      </ul>
      <p
        v-if="partial"
        class="section-line"
      >
        {{ t('workItem.reviewPartial') }}
      </p>
    </section>
    <VDisclosure v-if="threads.length">
      <template #summary>{{ t('workItem.reviewThreads', { n: threads.length }) }}</template>
      <ul class="section-line">
        <li
          v-for="thread in threads"
          :key="thread.id"
        >
          <span>{{ thread.author }}</span>
          <RichText :source="thread.body" />
        </li>
      </ul>
    </VDisclosure>
    <VDisclosure v-if="item.conditions_changed">
      <template #summary>{{ t('workItem.reviewReworded') }}</template>
      <ul class="section-line">
        <li
          v-for="(phrase, index) in item.conditions_changed.removed"
          :key="index"
        >
          {{ phrase }}
        </li>
        <li
          v-for="part in item.conditions_changed.moved"
          :key="part.to"
        >
          <RichText
            :source="t('workItem.reviewMoved', { n: part.count, to: part.to })"
            inline
          />
        </li>
      </ul>
    </VDisclosure>
  </div>
</template>

<style scoped>
.review-sources {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
  overflow-wrap: anywhere;
}

.section-line {
  margin: 0;
}

.review-source-link {
  text-align: start;
  white-space: normal;
}
</style>
