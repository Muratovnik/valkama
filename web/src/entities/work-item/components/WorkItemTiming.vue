<script setup lang="ts">
/** Tiles show one age and keep their single open target. The waiting list instead
 * shows the duration it was sorted by; the inspector can reveal both facts. */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import ActivityDetail from '@/entities/work-item/components/ActivityDetail.vue'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { agoWords, spanWords, spanWordsOf } from '@/shared/lib/timeSpan.ts'
import { useMinuteClock } from '@/shared/lib/useMinuteClock.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  timing: NonNullable<WorkItemBrief['timing']>
  details?: boolean
  waiting?: boolean
}>()
const { t } = useI18n()
const now = useMinuteClock()
const words = computed(() => spanWordsOf(t))
const state = computed(() =>
  props.timing.state_since
    ? t('workTiming.state', {
        duration: spanWords(now.value - Date.parse(props.timing.state_since), words.value),
      })
    : '',
)
const age = computed(() =>
  agoWords(Date.parse(props.timing.last_activity_at), now.value, words.value),
)
const label = computed(() => t('workTiming.activity', { age: age.value }))
</script>

<template>
  <span class="work-timing">
    <ActivityDetail
      v-if="details"
      :timing="timing"
      :label="label"
      :age="age"
      :state="state"
    />
    <time
      v-else-if="waiting && timing.state_since"
      :datetime="timing.state_since"
    >
      {{ state }}
    </time>
    <time
      v-else
      class="activity-age"
      :aria-label="label"
      :datetime="timing.last_activity_at"
    >
      <VIcon
        name="clock"
        :size="14"
      />
      <span class="trimmed-word">{{ age }}</span>
    </time>
  </span>
</template>

<style scoped>
.work-timing {
  display: flex;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.activity-age {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
}
</style>
