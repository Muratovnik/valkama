<script setup lang="ts">
/**
 * The period's three figures — agent time, tokens and the cost estimated at API prices — each
 * with how it moved from the period it is compared with, named by its days. They are also the
 * choice of what the charts below draw: one radio group, each tile a segment, the chosen one
 * pressed, and marked by a check beside its name as well as by its ground. The tokens say what
 * they count — what was processed anew, by kind — and the cache reads they leave apart. The
 * notes, comparison and hourly rates wrap in their tile so their numbers can be read without
 * hovering. A figure cut short says itself whole over its own place (`clipped`), as every cut text does. Each tile's
 * figure names its measure (`data-measure`), and so tells the tiles apart from any other radio;
 * its change names which way it went (`data-direction`). The kinds included in the token
 * figure (`data-token-kind`) keep their spoken description and a visible label beside each icon.
 *
 * Beside each figure its measure stands step by step over the period the main chart draws — its
 * days, the hours of a single day, the minutes of the live hour — as a small trend
 * (`MiniTrend`) whose words say what it draws, as the rail's tile of the overview says its own.
 * It takes the place of the figure's line and keeps it with nothing to draw, so a new answer
 * changes the columns' heights and nothing around them.
 *
 * That the cost is an estimate and not a bill, and what the tokens count, the section's «ⓘ» says
 * (`useSectionCaveats`); tokens with no price are said in words under the cost, never folded into
 * a zero: a cost of nothing and a cost nobody knows are different.
 * A change is an arrow and words, never a colour alone. A period before with nothing in it says
 * so rather than inventing a percentage, a rise from a base too little for a share
 * (`risenFromLittle`) says what it rose from, and a figure absent on either side — no price, no
 * token counted — gives no change, with words that say which side has none. Narrowed to accounts
 * whose organizations' work on no account outweighed their own before, it says the account was
 * not known before (`LineChange`), as the section's table does.
 *
 * Under the change the tokens and the cost say what an hour of agent time took of them, beside
 * the period before's (`perHour`): «$17.9/h, was 8.1». The line's hint says what it is of, the
 * cost's as the estimate it is. A period that worked no time has no such figure, and a period
 * before that was not read or worked none gives no «was»; the line keeps its place either way,
 * so the notes below start at the same place.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useOverviewWords } from '@/pages/analytics/composables/useOverviewWords.ts'
import { useSpendingWords } from '@/pages/analytics/composables/useSpendingWords.ts'
import { risenFromLittle } from '@/pages/analytics/utils/overviewFigures.ts'
import { perHour, tileFigures } from '@/pages/analytics/utils/panelAnswer.ts'
import { overviewFigures } from '@/pages/analytics/utils/railFigures.ts'
import { lineChangeOf, partialCost } from '@/pages/analytics/utils/usageFigures.ts'

import { MEASURES } from '@/shared/api/analyticsAddress.ts'
import type { Measure } from '@/shared/api/analyticsAddress.ts'
import type { Usage } from '@/shared/api/analyticsApi.ts'
import { tokensAnew } from '@/shared/lib/tokensAnew.ts'
import MiniTrend from '@/shared/ui/MiniTrend.vue'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  /** When the answer was asked for, which says which step is not over yet. */
  readAt: Date
  /** The answer the figures are of: its total, its steps and the period before, if read. */
  usage: Usage
}>()
const measure = defineModel<Measure>('measure', { required: true })

const { t } = useI18n()
const words = useSpendingWords()
const overviewWords = useOverviewWords()

const figures = computed(() => tileFigures(props.usage))
const backgroundNote = computed(() => {
  const background = props.usage.background
  if (!background) return []
  if (background.seconds === null) return [t('analytics.figures.backgroundUnavailable')]
  return [
    t('analytics.figures.backgroundDuration', { duration: words.duration(background.seconds) }),
  ]
})

/** The change of a measure, said against the days it is compared with; none when not read. */
function moved(value: Measure) {
  const { before, total } = figures.value
  if (!before) return { direction: 'unread', words: t('analytics.change.unread') }
  const change = lineChangeOf(value, total, before.spent, before.unplaced)
  const period = words.period(before.from, before.to)
  const steep = change.direction === 'up' && risenFromLittle(value, total, before.spent)
  return {
    direction: change.direction,
    words: steep
      ? overviewWords.risenFrom(value, before.spent, period)
      : words.change(value, change, period),
  }
}

/** What an hour of agent time took of a measure, in words; none of time, or without time. */
function rateOf(value: Measure) {
  if (value === 'time') return null
  const { before, total } = figures.value
  const rate = perHour(value, total, before?.spent ?? null)
  return rate ? words.perHour(value, rate) : null
}

/**
 * What the tokens figure counts, by kind — input, output, cache writes, what was processed
 * anew — and the cache reads it leaves apart; nothing when no request reported a token.
 */
const tokenKinds = computed(() => {
  const split = props.usage.total.tokens
  if (tokensAnew(split) === null) return { notes: [], parts: [] }
  const writes = [split.cache_write_5m, split.cache_write_1h].filter((count) => count !== null)
  const kinds = [
    { kind: 'input', count: split.input, icon: 'arrow-down' },
    { kind: 'output', count: split.output, icon: 'arrow-up' },
    {
      kind: 'cacheWrites',
      count: writes.length ? writes.reduce((sum, count) => sum + count, 0) : null,
      icon: 'database',
    },
  ]
  const parts = kinds.flatMap(({ kind, count, icon }) => {
    if (count === null) return []
    const figure = words.scale('tokens', count)
    return [{ kind, icon, label: t(`analytics.figures.kinds.${kind}`, { count: figure }) }]
  })
  const apart = split.cached_read
    ? [t('analytics.figures.cacheReads', { count: words.scale('tokens', split.cached_read) })]
    : []
  const counted = t('analytics.figures.anew', {
    kinds: parts.map((part) => part.label).join(', '),
  })
  return { notes: [counted, ...apart], parts }
})

const tiles = computed(() =>
  MEASURES.map((value) => {
    const { total } = figures.value
    const change = moved(value)
    const unpriced = words.unpriced(total)
    const notes = {
      time: backgroundNote.value,
      tokens: tokenKinds.value.notes,
      cost: unpriced
        ? [
            total.cost === null
              ? unpriced
              : t('analytics.figures.costExcluded', { tokens: unpriced }),
          ]
        : [],
    }[value]
    const label = tileLabel(value)
    const figure = words.figure(value, total)
    const steps = overviewFigures(props.usage, value, props.readAt)
    const said = rateOf(value)
    // The line per hour as its hint takes it: what it is of, and its own words.
    const rate = said ? { text: said.detail, words: said.line } : null
    return {
      value,
      label,
      figure,
      trend: words.trend(value, steps, props.usage.period.step),
      change: change.words,
      direction: change.direction,
      rate,
      notes,
    }
  }),
)

function tileLabel(value: Measure) {
  if (value === 'tokens') return t('analytics.figures.newTokens')
  const { total } = figures.value
  return partialCost(value, total) ? t('analytics.figures.partialCost') : words.measure(value)
}

const byValue = computed(() => new Map(tiles.value.map((tile) => [tile.value, tile])))
const tileOf = (value: Measure) => byValue.value.get(value)
</script>

<template>
  <SegmentedControl
    v-model="measure"
    class="spending-tiles"
    size="tile"
    :label="t('analytics.measures.label')"
    :options="tiles"
  >
    <template #option="{ option, chosen }">
      <span class="tile-body">
        <span class="tile-name">
          {{ option.label }}
          <VIcon
            v-if="chosen"
            class="tile-chosen"
            name="check"
            :size="14"
          />
        </span>
        <span class="tile-lead">
          <span
            v-tooltip.clipped="tileOf(option.value)?.figure"
            class="tile-figure one-line"
            :data-measure="option.value"
            >{{ tileOf(option.value)?.figure }}</span
          >
          <span class="tile-trend">
            <MiniTrend
              v-if="tileOf(option.value)"
              :label="tileOf(option.value)?.trend.label ?? ''"
              :points="tileOf(option.value)?.trend.points ?? []"
            />
          </span>
        </span>
        <span class="tile-details">
          <span class="tile-comparison">
            <span
              class="tile-change"
              :data-direction="tileOf(option.value)?.direction"
              >{{ tileOf(option.value)?.change }}</span
            >
            <span
              v-if="option.value !== 'time'"
              v-tooltip.detail="tileOf(option.value)?.rate"
              class="tile-rate"
              >{{ tileOf(option.value)?.rate?.words }}</span
            >
          </span>
          <span
            v-if="tileOf(option.value)?.notes.length"
            class="tile-notes"
          >
            <span
              v-for="(note, at) in tileOf(option.value)?.notes"
              :key="note"
              class="tile-note"
            >
              <template v-if="option.value === 'tokens' && at === 0">
                <span class="visually-hidden">{{ note }}</span>
                <span
                  class="tile-token-kinds"
                  aria-hidden="true"
                >
                  <span
                    v-for="part in tokenKinds.parts"
                    :key="part.kind"
                    class="tile-token-kind"
                    :data-token-kind="part.kind"
                  >
                    <VIcon
                      :name="part.icon"
                      :size="14"
                    />
                    {{ part.label }}
                  </span>
                </span>
              </template>
              <template v-else>{{ note }}</template>
            </span>
          </span>
        </span>
      </span>
    </template>
  </SegmentedControl>
</template>

<style scoped>
.spending-tiles {
  inline-size: 100%;
}

/* The middle figure breaks down three token kinds. Once even the side tiles keep
   their 13.5rem minimum, give that sentence more of the row before it wraps. */
@container (width >= 48rem) {
  .spending-tiles {
    --segmented-tile-columns: minmax(0, 1fr) minmax(0, 1.4fr) minmax(0, 1fr);
  }
}

/* What a tile says: its name, its figure and trend, its change and its notes. */
.tile-body {
  display: grid;
  gap: var(--space-1);
  align-content: start;
  min-width: 0;
}

.tile-name {
  display: flex;
  gap: var(--space-1);
  align-items: center;
  color: var(--color-text-muted);
  font: var(--font-field-label);
}

.tile-chosen {
  flex: none;
  color: var(--color-text);
}

/* The figure and its trend on one line: the figure as wide as itself, the trend after it at the
   tile's end, as wide as it may be up to its own measure and never so narrow it says nothing.
   A narrow tile takes its room from the trend alone: the figure does not shrink, so it is cut
   only where even the trend at its narrowest leaves it too little, which its largest width says.
   A share of the shrink however small, a third of a pixel of a hundred, cost the figure its last
   characters to the ellipsis. The trend is about as tall as the figure's line, and keeps its
   place with nothing to draw. */
.tile-lead {
  display: flex;
  gap: var(--space-3);
  justify-content: space-between;
  align-items: flex-end;
  min-width: 0;
}

.tile-trend {
  display: grid;
  flex: 0 100 8rem;
  min-inline-size: var(--space-12);
}

.tile-figure {
  flex: none;
  max-inline-size: calc(100% - var(--space-12) - var(--space-3));
  color: var(--color-text);
  font: var(--font-drawer-title);
  font-variant-numeric: tabular-nums;
}

/* Keep the hourly rate below the comparison. A breakdown that fits beside
   them leaves the chart two more lines, and drops below them on a narrow tile. */
.tile-details,
.tile-comparison,
.tile-notes {
  display: grid;
  gap: var(--space-1);
  align-content: start;
  min-inline-size: 0;
}

.tile-details {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 15rem), 1fr));
  column-gap: var(--space-4);
}

/* At desktop widths the three named token counts fit beside their comparison.
   Keeping them together leaves the overview plot the extra line. */
@container (width >= 80rem) {
  .spending-tiles {
    --segmented-tile-columns: minmax(0, 1fr) minmax(0, 2fr) minmax(0, 1fr);
  }

  .tile-details:has(.tile-token-kinds) {
    grid-template-columns: minmax(0, 1fr) minmax(0, 2.25fr);
  }
}

.tile-change,
.tile-rate,
.tile-note {
  min-inline-size: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

/* A line per hour keeps its place with nothing to say, so the tile keeps its height. */
.tile-rate {
  min-block-size: 1lh;
  font-variant-numeric: tabular-nums;
}

/* Wrap between counts, keeping each icon and its figure together even on a narrow tile. */
.tile-token-kinds {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  align-items: baseline;
}

.tile-token-kind {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  white-space: nowrap;
}

/* The breakdown is part of the figure. Keep its smaller numbers as legible as the rate. */
.tile-note {
  font-variant-numeric: tabular-nums;
}
</style>
