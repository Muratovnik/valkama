<script setup lang="ts">
/**
 * What else a review can be decided by, behind one press: the task's description, its other
 * questions, its discussions and the conditions that changed under way. On the task's own card
 * (`onCard`) the description and the discussions stand beside the question already.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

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
  onCard?: boolean
}>()
const emit = defineEmits<{ question: [entry: InputRequestEntry] }>()
const { t } = useI18n()
const composed = useComposedText()
const description = computed(() => (props.onCard ? '' : props.item.description))
const threads = computed(() =>
  props.onCard
    ? []
    : props.item.comments.filter(
        (comment) =>
          comment.reply_to === null &&
          comment.reply_to_request === null &&
          comment.kind === 'comment',
      ),
)
const some = computed(() =>
  Boolean(
    description.value ||
    props.related.length ||
    props.partial ||
    threads.value.length ||
    props.item.conditions_changed,
  ),
)
const promptFor = (entry: InputRequestEntry) => composed.prompt(entry.request)
</script>

<template>
  <VDisclosure
    v-if="some"
    data-kind-part="more"
  >
    <template #summary>{{ t('workItem.evidence.more') }}</template>
    <div class="review-sources">
      <VDisclosure v-if="description">
        <template #summary>{{ t('workItem.reviewDescription') }}</template>
        <RichText :source="description" />
      </VDisclosure>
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
  </VDisclosure>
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
