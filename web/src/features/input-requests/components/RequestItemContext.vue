<script setup lang="ts">
/**
 * What the task a question stands on has come to, beside the question: its closing summary and
 * its conditions, as its card shows them, so that answering needs no visit to the card. The
 * card's number and title are the question's own head.
 *
 * A review shows both itself, over its answers, and a goal its conditions
 * (`RequestKindSubject`), so what stands there already is not said again. A task with neither
 * shows nothing. A document the summary names opens as one named by the question does.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useQuestionItem } from '@/features/input-requests/composables/useQuestionItem.ts'
import type { QuestionKind } from '@/features/input-requests/utils/questionRecord.ts'

import { provideDocumentLinks } from '@/entities/project-document/documentLinks.ts'
import WorkItemChecks from '@/entities/work-item/components/WorkItemChecks.vue'
import WorkItemOutcome from '@/entities/work-item/components/WorkItemOutcome.vue'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import { planningSpaceEntity } from '@/shared/api/platformPlanningRefs.ts'

const props = defineProps<{ entry: InputRequestEntry; kind: QuestionKind }>()
const emit = defineEmits<{ condition: [id: string] }>()
const { t } = useI18n()
const root = ref<HTMLElement | null>(null)
provideDocumentLinks(() => ({
  space: planningSpaceEntity(props.entry.target.space_ref).resource_id,
}))
/** One card can hold a question and the review of the same task, so it outlives a step between them. */
const shows = () => props.kind !== 'review'
const { failed, item } = useQuestionItem(() => props.entry, shows, root)
const conditions = computed(() => props.kind !== 'goal' && Boolean(item.value?.checklist.length))
</script>

<template>
  <aside
    ref="root"
    class="item-context"
    :aria-label="t('requests.hub.context', { reference: entry.request.reference })"
  >
    <p
      v-if="failed && shows()"
      class="item-context-note"
      role="status"
    >
      {{ t('requests.hub.contextUnread') }}
    </p>
    <template v-if="item && shows()">
      <WorkItemOutcome
        v-if="item.summary"
        heading="h4"
        data-context-part="outcome"
        :item="item"
      />
      <WorkItemChecks
        v-if="conditions"
        data-context-part="conditions"
        :item="item"
        linked
        opened
        @condition="emit('condition', $event)"
      />
    </template>
  </aside>
</template>

<style scoped>
.item-context {
  --font-outcome-title: var(--font-detail);

  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  align-content: start;
  min-width: 0;
  font: var(--font-detail);
}

.item-context-note {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
