<script setup lang="ts">
/**
 * One row of a list on the home page: a name to open, one quiet line of what it is and where,
 * and how long ago at the end. Every list of the page draws this row, whatever it leads to: an
 * address (`route`) or, without one, a press the host carries out.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { takeLinkPress } from '@/shared/lib/linkPress.ts'
import { agoWords, spanWordsOf } from '@/shared/lib/timeSpan.ts'
import { useMinuteClock } from '@/shared/lib/useMinuteClock.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const props = defineProps<{
  /** When, as an ISO time. */
  at: string
  /** What it is and where, in the order it is read. */
  facts: readonly string[]
  route: PlatformRoute | null
  title: string
  /** The facts are words to read, such as an answer, and take two lines. */
  said?: boolean
}>()
const emit = defineEmits<{ open: [] }>()
const { t } = useI18n()
const now = useMinuteClock()
const ago = computed(() => agoWords(Date.parse(props.at), now.value, spanWordsOf(t)))
const line = computed(() => props.facts.filter(Boolean).join(' · '))
const cut = computed(() => (props.said ? 'two-lines' : 'one-line'))
const link = computed(() =>
  props.route
    ? ({ tag: 'a', href: serializePlatformRoute(props.route) } as const)
    : ({ tag: 'button', type: 'button' } as const),
)
function press(event: MouseEvent) {
  if (props.route ? takeLinkPress(event) : event.type === 'click') emit('open')
}
</script>

<template>
  <component
    :is="link.tag"
    v-bind="link"
    class="home-row row-state"
    @click="press"
    @auxclick="press"
  >
    <span
      v-work-item-title="title"
      v-tooltip.clipped="title"
      class="row-title two-lines"
    />
    <time
      class="row-ago"
      :datetime="at"
      >{{ ago }}</time
    >
    <span class="row-line">
      <slot name="mark" />
      <span
        v-tooltip.clipped="line"
        :class="cut"
        >{{ line }}</span
      >
    </span>
  </component>
</template>

<style scoped src="@/shared/ui/rowStates.css"></style>
<style scoped>
.home-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--space-half) var(--space-4);
  align-items: baseline;
  width: 100%;
  padding: var(--space-2) var(--space-3);
  border: 0;
  color: var(--color-text);
  font: var(--font-detail);
  text-align: start;
  text-decoration: none;
  cursor: pointer;
}

.row-title {
  font: var(--font-name);
}

.row-ago,
.row-line {
  color: var(--color-text-muted);
}

.row-ago {
  white-space: nowrap;
}

.row-line {
  display: flex;
  grid-column: 1 / -1;
  gap: var(--space-3);
  align-items: center;
  min-width: 0;

  /* A row with a state's mark is as tall as one without. */
  min-height: var(--space-6);
}
</style>
