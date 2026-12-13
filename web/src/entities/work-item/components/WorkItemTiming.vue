<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { createReusableTemplate } from '@vueuse/core'

import { useWorkTimingWords } from '@/entities/work-item/composables/useWorkTimingWords.ts'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import InfoTip from '@/shared/ui/InfoTip.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  timing: NonNullable<WorkItemBrief['timing']>
  compact?: boolean
  standalone?: boolean
}>()
const [DefineActivity, Activity] = createReusableTemplate()
// A tile's own open button reads the date as the arrows walk its column.
const tabStop = computed(() => (props.compact ? -1 : undefined))
const { t, d } = useI18n()
const wordsOf = useWorkTimingWords()
const words = computed(() => wordsOf(props.timing))
const combined = computed(
  () => props.compact && props.timing.last_activity_at === props.timing.state_since,
)
const lastActivity = computed(() => d(new Date(props.timing.last_activity_at), 'activity'))
const label = computed(() => t('workTiming.activity', { age: words.value.age }))
</script>

<template>
  <span class="work-timing">
    <DefineActivity>
      <time
        v-tooltip.detail="lastActivity"
        :class="{ 'activity-age': !combined }"
        :datetime="timing.last_activity_at"
        :tabindex="tabStop"
      >
        <template v-if="combined">{{ words.state }}</template>
        <template v-else>
          <VIcon
            name="clock"
            :size="14"
          />
          <span class="visually-hidden">{{ label }}</span>
          <span aria-hidden="true">{{ words.age }}</span>
        </template>
      </time>
    </DefineActivity>
    <time
      v-if="timing.state_since && !combined"
      :datetime="timing.state_since"
    >
      {{ words.state }}
    </time>
    <InfoTip
      v-if="standalone"
      :label="label"
    >
      <template #trigger="{ toggle, popup }">
        <button
          type="button"
          class="activity-detail"
          :aria-description="lastActivity"
          :aria-controls="popup.controls"
          :aria-expanded="popup.expanded"
          @click="toggle"
        >
          <Activity />
        </button>
      </template>
      {{ lastActivity }}
    </InfoTip>
    <Activity v-else />
  </span>
</template>

<style scoped>
.activity-detail {
  display: inline-flex;
  align-items: center;
  min-block-size: var(--size-control-inline);
  padding: 0;
  border: 0;
  color: inherit;
  font: inherit;
  text-decoration: underline dotted;
  text-underline-offset: 0.2em;
  background: none;
  cursor: help;
}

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
