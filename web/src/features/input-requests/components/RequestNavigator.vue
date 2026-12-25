<script setup lang="ts">
/**
 * The way through «Needs my answer», over the question on show: «Question N of M», where M
 * counts the questions of the tab still waiting and N is the one on show, and a step to the one
 * before and after. Over one that does not wait, answered here or opened from the day's answers,
 * only how many wait is said; a step goes on from its place, or to the first of them.
 *
 * A step shows the next question and leaves focus on the step, so that pressing it again goes
 * on. The arrows do the same from any control of the group, and Home and End go to the first and
 * the last. The count itself goes to where the question is answered: its first field takes
 * focus, as an in-page link's target does. The steps stand after it at the line's end, so a count
 * that gains a digit grows away from them.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { NAVIGATION_KEYS } from '@/shared/lib/navigationKeys.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  /** The place of the question on show among them; -1 for one off the way. */
  at: number
  /** The questions of the tab still waiting, and the one on show. */
  total: number
  /** How many wait, where the one on show does not. */
  left?: number | null
  /** It shares a narrow line: the place is said by its numbers alone, its name says all of it. */
  short?: boolean
}>()
const emit = defineEmits<{ answer: []; go: [place: number] }>()
const { t } = useI18n()

const place = computed(() =>
  typeof props.left === 'number'
    ? t('requests.count', { count: props.left })
    : t('requests.hub.place', { n: props.at + 1, m: props.total }),
)
const drawn = computed(() =>
  props.short && typeof props.left !== 'number'
    ? t('requests.hub.placeShort', { n: props.at + 1, m: props.total })
    : place.value,
)
const named = computed(() => (drawn.value === place.value ? undefined : place.value))

function go(to: number) {
  const next = Math.min(Math.max(to, 0), props.total - 1)
  if (next !== props.at) emit('go', next)
}
function walk(event: KeyboardEvent) {
  const to = {
    [NAVIGATION_KEYS.first]: 0,
    [NAVIGATION_KEYS.last]: props.total - 1,
    [NAVIGATION_KEYS.next]: props.at + 1,
    [NAVIGATION_KEYS.previous]: props.at - 1,
  }[event.key]
  if (to === undefined || event.altKey || event.ctrlKey || event.metaKey) return
  event.preventDefault()
  go(to)
}
</script>

<template>
  <div
    class="request-navigator reach-compact-row"
    role="group"
    :aria-label="t('requests.hub.nav')"
  >
    <VButton
      v-tooltip.detail="t('requests.hub.toAnswer')"
      class="request-navigator-place"
      variant="text"
      :aria-label="named"
      flush
      reach
      @click="emit('answer')"
      @keydown="walk"
    >
      <span
        class="request-navigator-now"
        aria-live="polite"
        >{{ drawn }}</span
      >
    </VButton>
    <VButton
      v-tooltip.name="t('requests.hub.previous')"
      variant="ghost"
      :aria-label="t('requests.hub.previous')"
      icon
      @click="go(at - 1)"
      @keydown="walk"
    >
      <VIcon name="arrow-up" />
    </VButton>
    <VButton
      v-tooltip.name="t('requests.hub.next')"
      variant="ghost"
      :aria-label="t('requests.hub.next')"
      icon
      @click="go(at + 1)"
      @keydown="walk"
    >
      <VIcon name="arrow-down" />
    </VButton>
  </div>
</template>

<style scoped>
/* A group of icons, closer to each other than to what stands beside the group. */
.request-navigator {
  display: flex;
  align-items: center;
  min-width: 0;
}

.request-navigator-now {
  font-variant-numeric: tabular-nums;
}
</style>

<style scoped src="@/shared/ui/reach.css"></style>
