<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { agoWords, spanWords, spanWordsOf } from '@/shared/lib/timeSpan.ts'
import { useMinuteClock } from '@/shared/lib/useMinuteClock.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{ timing: NonNullable<WorkItemBrief['timing']>; compact?: boolean }>()
const { t, d } = useI18n()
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
const lastActivity = computed(() => d(new Date(props.timing.last_activity_at), 'activity'))
</script>

<template>
  <span class="work-timing">
    <time
      v-if="timing.state_since"
      :datetime="timing.state_since"
    >
      {{ t('workTiming.state', { duration: duration }) }}
    </time>
    <time
      v-if="!compact || timing.last_activity_at !== timing.state_since"
      v-tooltip.detail="lastActivity"
      class="activity-age"
      :datetime="timing.last_activity_at"
    >
      <VIcon
        name="clock"
        :size="14"
      />
      <span class="visually-hidden">{{ t('workTiming.activity', { age }) }}</span>
      <span aria-hidden="true">{{ age }}</span>
    </time>
  </span>
</template>

<style scoped>
.activity-age {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
}

.work-timing {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}
</style>
