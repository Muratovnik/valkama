<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useWorkTimingWords } from '@/entities/work-item/composables/useWorkTimingWords.ts'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{ timing: NonNullable<WorkItemBrief['timing']>; compact?: boolean }>()
const { t, d } = useI18n()
const wordsOf = useWorkTimingWords()
const words = computed(() => wordsOf(props.timing))
const combined = computed(
  () => props.compact && props.timing.last_activity_at === props.timing.state_since,
)
const lastActivity = computed(() => d(new Date(props.timing.last_activity_at), 'activity'))
</script>

<template>
  <span class="work-timing">
    <time
      v-if="timing.state_since && !combined"
      :datetime="timing.state_since"
    >
      {{ words.state }}
    </time>
    <time
      v-tooltip.detail="lastActivity"
      :class="{ 'activity-age': !combined }"
      :datetime="timing.last_activity_at"
    >
      <template v-if="combined">{{ words.state }}</template>
      <template v-else>
        <VIcon
          name="clock"
          :size="14"
        />
        <span class="visually-hidden">{{ t('workTiming.activity', { age: words.age }) }}</span>
        <span aria-hidden="true">{{ words.age }}</span>
      </template>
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
