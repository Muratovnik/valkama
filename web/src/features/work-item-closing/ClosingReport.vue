<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ClosingSummary } from '@/shared/api/planningClosingApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import RichText from '@/shared/ui/RichText.vue'

const props = defineProps<{ item: WorkItem; summary?: ClosingSummary }>()
const { t } = useI18n()
const doneLabel = computed(() =>
  t(
    props.item.summary?.done.trim()
      ? 'workItem.closeActions.report.kept'
      : 'workItem.closeActions.report.done',
  ),
)
const fields = computed(() => {
  const { done = '', next = '', why = '' } = props.summary ?? {}
  return [
    { label: doneLabel.value, words: done },
    { label: t('workItem.closeActions.report.next'), words: next },
    { label: t('workItem.closeActions.report.why'), words: why },
  ].filter((field) => field.words)
})
</script>

<template>
  <section class="closing-report">
    <strong v-if="!summary">{{ t('workItem.closeActions.report.keep') }}</strong>
    <template v-else>
      <strong>{{ t('workItem.closeActions.report.write', { reference: item.reference }) }}</strong>
      <dl class="closing-fields">
        <template
          v-for="field in fields"
          :key="field.label"
        >
          <dt class="closing-label">{{ field.label }}</dt>
          <dd class="closing-words"><RichText :source="field.words" /></dd>
        </template>
      </dl>
      <div v-if="item.summary?.friction">{{ t('workItem.closeActions.report.friction') }}</div>
    </template>
  </section>
</template>

<style scoped>
.closing-report {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.closing-fields {
  display: grid;
  margin: 0;
}

.closing-label {
  color: var(--color-text-muted);
}

.closing-words {
  margin: 0;

  &:not(:last-child) {
    margin-block-end: var(--space-2);
  }
}
</style>
