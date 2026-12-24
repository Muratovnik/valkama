<script setup lang="ts">
/** The inspector has one panel for hover and press. A press on an already
 * previewed age pins that very panel, so neither its text nor its position jumps. */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useEventListener, useTimeoutFn } from '@vueuse/core'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import InfoTip from '@/shared/ui/InfoTip.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{
  age: string
  date: string
  label: string
  state: string
  stateSince: string
  timing: NonNullable<WorkItemBrief['timing']>
  updated: string
}>()

const { t } = useI18n()
const activityAt = computed(() =>
  t('workTiming.activityAt', {
    date: props.date,
  }),
)
function description(popup: { controls?: string; expanded?: boolean }) {
  return popup.expanded ? popup.controls : undefined
}
/** The age is what stands on the screen; its name says what it is the age of. */
const named = computed(() => `${props.age} · ${props.label}`)
const tip = ref<InstanceType<typeof InfoTip> | null>(null)
let previewing: HTMLElement | null = null

function dismissPreview() {
  if (!previewing) return
  previewing = null
  tip.value?.close()
}

// Allow the pointer to cross the gap to the panel without dismissing it.
const { start: leave, stop: stay } = useTimeoutFn(dismissPreview, 200, { immediate: false })

type Toggle = (event: Event) => void
function preview(event: PointerEvent | FocusEvent, expanded: boolean | undefined, toggle: Toggle) {
  stay()
  const trigger = event.currentTarget
  if (expanded || !(trigger instanceof HTMLElement)) return
  if ('pointerType' in event && event.pointerType === 'touch') return
  if (event.type === 'focus' && !trigger.matches(':focus-visible')) return
  previewing = trigger
  toggle(event)
}

function press(event: Event, expanded: boolean | undefined, toggle: Toggle) {
  stay()
  if (!expanded || !previewing) toggle(event)
  previewing = null
}

// A hover can open the panel without moving keyboard focus to its button.
useEventListener(
  document,
  'keydown',
  (event) => {
    if (event.key !== 'Escape' || previewing?.getAttribute('aria-expanded') !== 'true') return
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
        :aria-label="named"
        :aria-controls="popup.controls"
        :aria-expanded="popup.expanded"
        :aria-describedby="description(popup)"
        @focus="preview($event, popup.expanded, toggle)"
        @pointerenter="preview($event, popup.expanded, toggle)"
        @pointerleave="leave()"
        @click="press($event, popup.expanded, toggle)"
      >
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
      <time
        class="activity-time"
        :datetime="timing.last_activity_at"
      >
        <strong>{{ activityAt }}</strong> <span>{{ age }}</span>
      </time>
      <time
        v-if="timing.state_since"
        class="activity-time"
        :datetime="timing.state_since"
        ><strong>{{ stateSince }}</strong> <span>{{ state }}</span></time
      >
      <span v-if="updated">{{ updated }}</span>
    </span>
  </InfoTip>
</template>

<style scoped>
.activity-facts {
  display: grid;
  gap: var(--space-3);
  user-select: text;
}

.activity-time {
  display: grid;
  gap: var(--space-1);
}
</style>
