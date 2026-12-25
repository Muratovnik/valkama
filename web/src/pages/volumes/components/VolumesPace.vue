<script setup lang="ts">
/**
 * Whether the work is kept up with, drawn: how many tasks came and how many closed in the last
 * days up to today, two bars of one scale over each other, so the longer one is the answer. What
 * that did to the open ones, in words, is its hint and its description to assistive technology.
 * A press opens the flow, which says the same pace day by day.
 *
 * It is the pace the flow section says (`VolumesFlow`), read from the same field of the same
 * answer, so the two never differ: its window stays put whatever period the page is of, and it
 * counts tasks of the main store alone, which its hint says while an attached store holds work.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { Volumes } from '@/shared/api/volumesReadApi.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const props = defineProps<{
  /** Whether a store attached beside the main one holds work these bars do not count. */
  attached: boolean
  pace: Volumes['flow']['pace']
}>()
const emit = defineEmits<{ open: [] }>()

const { n, t } = useI18n()

/** The two counts, each as long as its share of the greater; the closed ones in the hue. */
const bars = computed(() => {
  const { closed, created } = props.pace.recent
  const longest = Math.max(closed, created, 1)
  return [
    { key: 'created', count: created, slot: 'other' },
    { key: 'closed', count: closed, slot: '1' },
  ].map(({ key, count, slot }) => ({
    key,
    slot,
    figure: n(count),
    label: t(`volumes.pace.${key}`),
    share: count / longest,
  }))
})
type Bar = (typeof bars.value)[number]
const barStyle = ({ share }: Bar) => ({ inlineSize: `${100 * share}%` })

const hint = computed(() => {
  const { closed, created } = props.pace.recent
  const change = Math.abs(created - closed)
  return [
    created + closed === 0
      ? t('volumes.pace.quiet')
      : t(`volumes.pace.${props.pace.recent.trend}`, { count: n(change) }, change),
    props.attached && t('volumes.pace.ownStore'),
    t('volumes.pace.open'),
  ]
    .filter(Boolean)
    .join(' · ')
})
</script>

<template>
  <section
    class="volumes-pace"
    data-region="recent"
    :aria-label="t('volumes.pace.window', { days: pace.recent.days })"
  >
    <h2 class="volumes-pace-title">{{ t('volumes.pace.window', { days: pace.recent.days }) }}</h2>
    <button
      v-tooltip.detail="hint"
      class="volumes-pace-bars"
      type="button"
      :aria-description="hint"
      @click="emit('open')"
    >
      <span
        v-for="bar in bars"
        :key="bar.key"
        class="volumes-pace-row"
        :data-measure="bar.key"
      >
        <span>{{ bar.label }}</span>
        <span class="volumes-pace-track">
          <span
            class="volumes-pace-bar series-fill"
            :data-slot="bar.slot"
            :style="barStyle(bar)"
          />
        </span>
        <span class="volumes-pace-figure">{{ bar.figure }}</span>
      </span>
    </button>
  </section>
</template>

<style scoped src="@/shared/ui/seriesFill.css"></style>

<style scoped>
/* The title and the bars stand on the rows of the titles and the tiles beside them. */
.volumes-pace {
  display: grid;
  grid-template-rows: subgrid;
  grid-row: span 2;
  min-width: 0;
  margin-block-start: var(--space-2);
}

.volumes-pace-title {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

/* The names, the bars and the figures of both rows stand in the same three columns. */
.volumes-pace-bars {
  display: grid;
  grid-template-columns: auto minmax(var(--space-8), 1fr) auto;
  column-gap: var(--space-2);
  min-width: 0;
  padding: var(--space-1) var(--space-3);
  border: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  text-align: start;
  background: var(--color-surface);
  border-radius: var(--radius-control);
  cursor: pointer;

  &:hover {
    background: var(--color-surface-hover);
  }

  &:focus-visible {
    outline: var(--size-focus-ring) solid var(--color-focus-ring);
    outline-offset: var(--space-hair);
  }
}

.volumes-pace-row {
  display: grid;
  grid-template-columns: subgrid;
  grid-column: 1 / -1;
  align-items: center;
}

.volumes-pace-track {
  display: flex;
}

.volumes-pace-bar {
  min-inline-size: 0;
  block-size: var(--space-2);
  border-radius: var(--radius-status);
}

.volumes-pace-figure {
  color: var(--color-text);
  font: var(--font-label);
  font-variant-numeric: tabular-nums;
  text-align: end;
}
</style>
