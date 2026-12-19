<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import ActivityDetail from '@/entities/work-item/components/ActivityDetail.vue'
import { useWorkTimingWords } from '@/entities/work-item/composables/useWorkTimingWords.ts'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  timing: NonNullable<WorkItemBrief['timing']>
  compact?: boolean
  standalone?: boolean
  /** A list ordered by waiting time names that measure instead of activity age. */
  stateFirst?: boolean
  updatedAt?: string
}>()
// A tile's own open button reads the date as the arrows walk its column.
const tabStop = computed(() => (props.compact ? -1 : undefined))
const { t, d } = useI18n()
const wordsOf = useWorkTimingWords()
const words = computed(() => wordsOf(props.timing))
const lastActivity = computed(() => d(new Date(props.timing.last_activity_at), 'activity'))
const stateSince = computed(() =>
  props.timing.state_since
    ? t('workTiming.stateSince', { date: d(new Date(props.timing.state_since), 'activity') })
    : '',
)
const label = computed(() => t('workTiming.activity', { age: words.value.age }))
const activityCaption = computed(() =>
  props.updatedAt === props.timing.last_activity_at ? '' : label.value,
)
const statePrimary = computed(() => props.stateFirst && Boolean(props.timing.state_since))
const primary = computed(() => (statePrimary.value ? words.value.state : words.value.age))
const primaryLabel = computed(() => (statePrimary.value ? words.value.state : label.value))
const primaryAt = computed(
  () =>
    // An absent date must not produce a misleading datetime attribute.
    (statePrimary.value ? props.timing.state_since : props.timing.last_activity_at) ?? undefined,
)
const detail = computed(() =>
  [t('workTiming.activityAt', { date: lastActivity.value }), stateSince.value, words.value.state]
    .filter(Boolean)
    .join('\n'),
)
</script>

<template>
  <span class="work-timing">
    <ActivityDetail
      v-if="standalone"
      :timing="timing"
      :label="label"
      :age="activityCaption"
      :date="lastActivity"
      :state-since="stateSince"
      :state="words.state"
    />
    <time
      v-else
      v-tooltip.detail="detail"
      class="activity-age"
      :datetime="primaryAt"
      :tabindex="tabStop"
    >
      <VIcon
        name="clock"
        :size="14"
      />
      <span class="visually-hidden">{{ primaryLabel }}</span>
      <span aria-hidden="true">{{ primary }}</span>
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
  align-items: center;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}
</style>
