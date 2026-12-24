<script setup lang="ts">
/**
 * The figures of one section under its name on the rail: a line of words — the total and how it
 * moved, the first value and its share, or the account of the tightest window of the quota and
 * its share — over a small chart, the overview's days (`MiniTrend`), a dimension's first shares
 * (`MiniShareBar`) or that one window's measured use (`WindowBar`).
 *
 * The account and both quota windows show an account name (data-rail-account="true")
 * with its reset time, on a line across the tile, and their share beside the bar. A task's name has
 * two lines even when the list fills a narrow screen, a session's has two beside the report.
 * Every state reserves the same name and chart space, even before there are words or a chart, so a tile
 * never moves its neighbours when its figures arrive, change or say they could not be read.
 * A note under the chart says what the figures leave out, as the accounts no source read: a tile
 * with nothing to say there has no line for it, and one still read keeps the room of the note it
 * said last, unseen.
 * Words that name no real value, and the words of a state, are in the quiet ink. While a new view
 * is read, figures of the last one are dimmed until the tile's own answer lands
 * (`readPending.css`).
 */
import { computed } from 'vue'

import type { RailTileModel } from '@/pages/analytics/composables/useRailTiles.ts'
import { useAnewDimmed, usePageStanding } from '@/pages/analytics/composables/useReadStanding.ts'
import { useReadWaitReport } from '@/pages/analytics/composables/useReadWaits.ts'

import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import MiniShareBar from '@/shared/ui/MiniShareBar.vue'
import MiniTrend from '@/shared/ui/MiniTrend.vue'
import { vTextRuns } from '@/shared/ui/textRuns.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import WaitOutline from '@/shared/ui/wait/WaitOutline.vue'
import WindowBar from '@/shared/ui/WindowBar.vue'

const props = defineProps<{
  /** Give an account and its reset time the whole line, and the share the bar's. */
  accountLine: boolean
  /** The chart the tile draws, which sets the height kept for it in every state. */
  chart: 'shares' | 'trend' | 'window'
  tile: RailTileModel
  /** Reserve two lines for a task or a narrow leading name. */
  wrapLead: boolean
}>()

const leadLines = computed(() => (props.wrapLead ? 'two-lines' : 'one-line'))

/** What the share beside the lead is a share of: the words of the bar under it. */
const asideDetail = computed(() => props.tile.shares?.label ?? props.tile.meter?.label)

/** Whether the tile waits for figures: its first read, or the next while the last ones stay. */
const busy = computed(() =>
  props.tile.busy || props.tile.state === 'loading' ? 'true' : undefined,
)

/** The page says the wait once for all its waits (`useReadWaits`), from the sign this reports. */
const { shown } = useLoadingPresence(() => props.tile.state === 'loading')
useReadWaitReport(shown)
const waits = computed(() => shown.value || props.tile.state === 'loading')

/** Dimmed while its figures are the last view's and a new view is read. */
const pending = useAnewDimmed(usePageStanding(), () => props.tile.busy)
</script>

<template>
  <span
    class="rail-tile"
    :class="{
      'read-pending': pending,
      'rail-tile-account': accountLine,
      'rail-tile-lead-wrap': wrapLead,
    }"
    :data-state="tile.state"
    :aria-busy="busy"
  >
    <span class="rail-tile-line">
      <span
        v-if="waits"
        class="rail-tile-lead"
        :class="leadLines"
        ><WaitOutline
          form="value"
          :shown="shown"
      /></span>
      <span
        v-else-if="tile.leadRuns"
        v-text-runs="tile.leadRuns"
        v-tooltip.detail="{ text: tile.leadDetail, words: tile.lead }"
        class="rail-tile-lead"
        :data-rail-account="accountLine"
        :class="[leadLines, { quiet: tile.quiet }]"
      />
      <span
        v-else
        v-tooltip.detail="{ text: tile.leadDetail, words: tile.lead }"
        class="rail-tile-lead"
        :data-rail-account="accountLine"
        :class="[leadLines, { quiet: tile.quiet }]"
        >{{ tile.lead }}</span
      >
      <span
        v-if="tile.aside && !shown"
        v-tooltip.detail="{ text: asideDetail, words: tile.aside }"
        class="rail-tile-aside one-line"
        >{{ tile.aside }}</span
      >
    </span>
    <span
      class="rail-tile-chart"
      :data-chart="chart"
    >
      <MiniTrend
        v-if="tile.trend && !shown"
        :label="tile.trend.label"
        :points="tile.trend.points"
      />
      <MiniShareBar
        v-else-if="tile.shares && !shown"
        v-tooltip.detail="tile.shares.label"
        :label="tile.shares.label"
        :parts="tile.shares.parts"
      />
      <WindowBar
        v-else-if="tile.meter && !shown"
        v-tooltip.detail="tile.meter.label"
        :label="tile.meter.label"
        :used="tile.meter.used"
        compact
      />
    </span>
    <span
      v-if="tile.note && !shown"
      v-tooltip.detail="tile.note.detail"
      class="rail-tile-note"
      data-rail-note
      >{{ tile.note.text }}</span
    >
    <span
      v-else-if="tile.noteRoom"
      class="rail-tile-note rail-tile-note-room"
      aria-hidden="true"
      >{{ tile.noteRoom }}</span
    >
  </span>
</template>

<style scoped>
.rail-tile {
  display: grid;
  gap: var(--space-1);
  min-inline-size: 0;
}

/* The lead gives way first. An aside wider than the line shows its full text on hover. */
.rail-tile-line {
  display: flex;
  gap: var(--space-2);
  align-items: baseline;
  min-inline-size: 0;
  block-size: 1lh;
  font: var(--font-detail);
  font-variant-numeric: tabular-nums;
}

.rail-tile-lead {
  flex: 1 1 auto;
  min-inline-size: 0;
  color: var(--color-text-muted);

  &.quiet {
    color: var(--color-text-tertiary);
  }
}

.rail-tile-aside {
  flex: none;
  min-inline-size: 0;
  max-inline-size: calc(100% - var(--space-2));
  color: var(--color-text-muted);
}

/* The chart's place, kept at its height while there is nothing to draw in it. */
.rail-tile-chart {
  display: grid;
  align-content: end;
  min-inline-size: 0;

  &[data-chart='trend'] {
    block-size: var(--space-6);
  }

  &[data-chart='shares'] {
    block-size: var(--space-2);
  }

  /* A thin window and the pace tick that stands over and under it. */
  &[data-chart='window'] {
    block-size: var(--space-3);
  }
}

.rail-tile-note {
  grid-column: 1 / -1;
  min-inline-size: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  text-wrap: balance;
}

.rail-tile-note-room {
  visibility: hidden;
}

/* Reserve the same two lines and percentage column while loading, on failure and when
   a reading is absent. The account gets the full width, including the space above the share. */
.rail-tile-account {
  grid-template-rows: 1lh 1lh;
  grid-template-columns: minmax(0, 1fr) minmax(0, max-content);
  gap: var(--space-1) var(--space-2);
  align-items: center;
  font: var(--font-detail);

  & .rail-tile-line {
    display: contents;
  }

  & .rail-tile-lead {
    grid-area: 1 / 1 / 2 / -1;
  }

  & .rail-tile-chart {
    grid-area: 2 / 1;
  }

  & .rail-tile-aside {
    grid-area: 2 / 2;
    max-inline-size: 100%;
    text-align: end;
  }
}

.rail-tile-lead-wrap .rail-tile-line {
  align-items: start;
  block-size: 2lh;
}
</style>

<style scoped src="@/pages/analytics/components/readPending.css"></style>
