<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { agoWords, spanWords, spanWordsOf } from '@/shared/lib/timeSpan.ts'
import { useMinuteClock } from '@/shared/lib/useMinuteClock.ts'

const props = defineProps<{ timing: NonNullable<WorkItemBrief['timing']> }>()
const { t } = useI18n()
const now = useMinuteClock()
const words = computed(() => spanWordsOf(t))
const duration = computed(() =>
  props.timing.state_since
    ? spanWords(now.value - Date.parse(props.timing.state_since), words.value)
    : '',
)
const age = computed(() =>
  agoWords(Date.parse(props.timing.last_activity_at), now.value, words.value),
)
</script>

<template>
  <span class="work-timing">
    <time
      v-if="timing.state_since"
      :datetime="timing.state_since"
    >
      {{ t('workTiming.state', { duration: duration }) }}
    </time>
    <time :datetime="timing.last_activity_at">
      {{ t('workTiming.activity', { age: age }) }}
    </time>
  </span>
</template>

<style scoped>
.work-timing {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}
</style>
