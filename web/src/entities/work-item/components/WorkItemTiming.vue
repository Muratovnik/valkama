<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import ActivityDetail from '@/entities/work-item/components/ActivityDetail.vue'
import TimingReading from '@/entities/work-item/components/TimingReading.vue'
import { useWorkTimingWords } from '@/entities/work-item/composables/useWorkTimingWords.ts'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import InfoTip from '@/shared/ui/InfoTip.vue'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  timing: NonNullable<WorkItemBrief['timing']>
  standalone?: boolean
  /** A list ordered by waiting time names that measure instead of activity age. */
  stateFirst?: boolean
  tabStop?: 0 | -1
  updatedAt?: string
}>()
const { t, d } = useI18n()
const wordsOf = useWorkTimingWords()
const words = computed(() => wordsOf(props.timing))
const lastActivity = computed(() => d(new Date(props.timing.last_activity_at), 'activity'))
const stateSince = computed(() =>
  props.timing.state_since
    ? t('workTiming.stateSince', { date: d(new Date(props.timing.state_since), 'activity') })
    : '',
)
const activityCaption = computed(() =>
  props.updatedAt === props.timing.last_activity_at ? '' : words.value.activity,
)
const statePrimary = computed(() => props.stateFirst && Boolean(props.timing.state_since))
const primary = computed(() => (statePrimary.value ? words.value.state : words.value.activity))
const primaryAt = computed(
  () =>
    // An absent date must not produce a misleading datetime attribute.
    (statePrimary.value ? props.timing.state_since : props.timing.last_activity_at) ?? undefined,
)
</script>

<template>
  <span class="work-timing">
    <ActivityDetail
      v-if="standalone"
      :timing="timing"
      :label="words.activity"
      :age="activityCaption"
      :date="lastActivity"
      :state-since="stateSince"
      :state="words.state"
    />
    <InfoTip
      v-else
      class="reading"
      :label="primary"
      interactive
    >
      <template #trigger="{ popup, toggle }">
        <VButton
          variant="text"
          size="inline"
          aria-haspopup="dialog"
          :tabindex="tabStop"
          :aria-controls="popup.controls"
          :aria-expanded="popup.expanded"
          flush
          @keydown.enter.stop
          @click.stop="toggle"
        >
          <time :datetime="primaryAt">{{ primary }}</time>
          <VIcon
            name="chevron-down"
            :size="14"
          />
        </VButton>
      </template>
      <TimingReading
        :activity="words.activity"
        :state="words.state"
      />
    </InfoTip>
  </span>
</template>

<style scoped>
.reading {
  max-inline-size: 100%;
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
