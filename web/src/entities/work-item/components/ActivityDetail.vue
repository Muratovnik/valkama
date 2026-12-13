<script setup lang="ts">
/** The inspector has one panel for hover and press. A press on an already
 * previewed age pins that very panel, so neither its text nor its position jumps. */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useEventListener, useTimeoutFn } from '@vueuse/core'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import InfoTip from '@/shared/ui/InfoTip.vue'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  age: string
  label: string
  state: string
  timing: NonNullable<WorkItemBrief['timing']>
}>()

const { d, t } = useI18n()
const activityAt = computed(() =>
  t('workTiming.activityAt', {
    date: d(new Date(props.timing.last_activity_at), 'activity'),
  }),
)
function description(popup: { controls?: string; expanded?: boolean }) {
  return popup.expanded ? popup.controls : undefined
}
const tip = ref<InstanceType<typeof InfoTip> | null>(null)
let previewing = false

function dismissPreview() {
  if (!previewing) return
  previewing = false
  tip.value?.close()
}

// Allow the pointer to cross the gap to the panel without dismissing it.
const { start: leave, stop: stay } = useTimeoutFn(dismissPreview, 200, { immediate: false })

type Toggle = (event: Event) => void
function preview(event: PointerEvent, expanded: boolean | undefined, toggle: Toggle) {
  stay()
  if (expanded || event.pointerType === 'touch') return
  previewing = true
  toggle(event)
}

function press(event: Event, expanded: boolean | undefined, toggle: Toggle) {
  stay()
  if (!expanded || !previewing) toggle(event)
  previewing = false
}

// A hover can open the panel without moving keyboard focus to its button.
useEventListener(
  document,
  'keydown',
  (event) => {
    if (event.key !== 'Escape' || !previewing) return
    event.stopPropagation()
    dismissPreview()
  },
  { capture: true },
)
</script>

<template>
  <InfoTip
    ref="tip"
    :label="label"
  >
    <template #trigger="{ popup, toggle }">
      <VButton
        size="inline"
        variant="text"
        :aria-label="label"
        :aria-controls="popup.controls"
        :aria-expanded="popup.expanded"
        :aria-describedby="description(popup)"
        @pointerenter="preview($event, popup.expanded, toggle)"
        @pointerleave="leave()"
        @click="press($event, popup.expanded, toggle)"
      >
        <VIcon
          name="clock"
          :size="14"
        />
        <time
          class="trimmed-word"
          :datetime="timing.last_activity_at"
          >{{ age }}</time
        >
      </VButton>
    </template>
    <span
      class="activity-facts"
      @pointerenter="stay()"
      @pointerleave="leave()"
    >
      <time :datetime="timing.last_activity_at">
        {{ activityAt }}
      </time>
      <time
        v-if="timing.state_since"
        :datetime="timing.state_since"
        >{{ state }}</time
      >
    </span>
  </InfoTip>
</template>

<style scoped>
.activity-facts {
  display: grid;
  gap: var(--space-1);
}
</style>
