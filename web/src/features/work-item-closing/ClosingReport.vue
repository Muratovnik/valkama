<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ClosingSummary } from '@/shared/api/planningClosingApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'

const props = defineProps<{ item: WorkItem; summary?: ClosingSummary }>()
const { t } = useI18n()
const doneLabel = computed(() =>
  t(
    props.item.summary?.done.trim()
      ? 'workItem.closeActions.report.kept'
      : 'workItem.closeActions.report.done',
  ),
)
</script>

<template>
  <section class="closing-report">
    <strong v-if="!summary">{{ t('workItem.closeActions.report.keep') }}</strong>
    <template v-else>
      <strong>{{ t('workItem.closeActions.report.write', { reference: item.reference }) }}</strong>
      <div>
        {{ doneLabel }}
        · <span>{{ summary.done }}</span>
      </div>
      <div>
        {{ t('workItem.closeActions.report.next') }} · <span>{{ summary.next }}</span>
      </div>
      <div v-if="summary.why">
        {{ t('workItem.closeActions.report.why') }} · <span>{{ summary.why }}</span>
      </div>
      <div v-if="item.summary?.friction">{{ t('workItem.closeActions.report.friction') }}</div>
    </template>
  </section>
</template>

<style scoped>
.closing-report {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
  font: var(--font-detail);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
</style>
