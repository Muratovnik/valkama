<script setup lang="ts">
/**
 * One measure broken down by one dimension, largest first: a row is a name, its value as the
 * reader reads it, and a bar showing its share of the total when supplied. Other rankings
 * compare values with the longest category. The rows that are not
 * categories — the folded tail, work with no task, work nobody can place — close the chart in a
 * list of their own, under names that say what they are, with their figures and no bar: they are
 * never ranked among the categories and never set their scale, except in a list of free text,
 * below, where each draws its bar. Each row says which it is (`data-kind`: `category`, or `other`,
 * `none` and `unknown` for the rows apart), so a reader counts the categories without reading the
 * layout that sets them apart.
 * `RankedBarsTable` is the same rows as a table.
 *
 * A row's figure (`valueText`) is the caller's words, and where the rows split a whole it says the
 * row's share after its amount, «4 d 1 h · 78 %»: the bars compare the rows on one base, and the
 * figure says how much of the whole each one is. No strip of the whole stands over the rows: as
 * thin as their bars and with no words of its own, it read as one more row.
 *
 * Presentational: rows and words come in, a press on a row that opens something goes out as
 * `select` with the row's key, and a press on a row that leads somewhere (`href`) as `follow`
 * with the press, for the host to open it in place or leave it to the browser. A row that acts
 * is named by what it does (`action`) or by its label, and its value describes it, after its whole
 * label where the action names a part of it, as a pair's names its first value. A row is a
 * mark of its chart: its hint, under the pointer or the keyboard, says what it does not print,
 * what the label leaves out (`detail`), under its name beside its series' swatch (`markHints.ts`),
 * and stands at its bar, the mark it declares (`data-hint-mark`), or at the row where it draws none.
 * A row's name takes one line and ends in an ellipsis where it is cut, said whole in that hint;
 * a name of two parts keeps its end whole and cuts its first part (`labelEnd`, `PairName`).
 * The rows are one stop for Tab, a row that opens something and one that only shows alike, walked
 * with the arrows, Home and End from the first ranked row to the last row apart (`useMarkWalk`),
 * so the keyboard reaches every row's hint as the pointer does.
 * The values stand in one column whatever the names do. In a narrow container the name takes a
 * line of its own over its bar, and so does a pair's at every width: its second part is a whole
 * value's name, as wide as a model's, which the one-line column of two-fifths of the row could not
 * hold beside any of the first. A `dense` chart, a few rows in a small card, keeps the name and
 * the value on one line and draws a thin bar under both; there each value is as wide as its own
 * figure, ending where the others end, and the name takes the rest of its row, so a long figure in
 * one row cuts no name in another.
 *
 * Rows named by free text (`freeText`), tasks and sessions by their titles, run to a sentence: each
 * name takes a line of its own at every width, the bar and the value under it, and wraps to two
 * lines at most before its ellipsis, so the reference a task's name starts with, «VAL-1228 …», is
 * never cut; a pair takes a line a part, each cut at its own end (`PairName`'s `stacked`). The rows
 * that are not categories close the list under a rule, unranked, each with a bar in its neutral on
 * one scale with the categories (`rankRows`'s `drawApart`), so a large «no task» still reads as
 * large.
 */
import { computed, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import type { SeriesSlot } from '@/shared/lib/seriesColors.ts'
import type { PlacedRow, RankedRow, RankedWords } from '@/shared/ui/chartGeometry.ts'
import { markPartId, markTag, rankRows } from '@/shared/ui/chartGeometry.ts'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import { namedHint } from '@/shared/ui/markHints.ts'
import PairName from '@/shared/ui/PairName.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import { useMarkWalk } from '@/shared/ui/useMarkWalk.ts'

const props = defineProps<{
  /** What the chart shows, as its accessible name: "Time by project". */
  label: string
  rows: readonly RankedRow[]
  words: RankedWords
  /** Each row a line of name and value over a thin bar, for a few rows in a small space. */
  dense?: boolean
  /** A histogram uses this shared request count as the scale and keeps bins in duration order. */
  distributionMax?: number
  /**
   * The rows are named by free text: each name on lines of its own, two at most, and the rows
   * that are not categories apart with their bars.
   */
  freeText?: boolean
  /** Rank work with no value and unknown work by their figures, with a bar (`rankRows`). */
  rankAll?: boolean
  /** The denominator of the share next to each bar, including unlisted values. */
  whole?: number | null
}>()
const emit = defineEmits<{ follow: [key: string, press: MouseEvent]; select: [key: string] }>()
const { locale } = useI18n()
const placed = computed(() => {
  const { distributionMax, whole } = props
  const scale = distributionMax === undefined ? undefined : { distributionMax }
  return rankRows(props.rows, locale.value, {
    rankAll: props.rankAll,
    drawApart: props.freeText,
    scale: whole == null ? scale : { whole },
  })
})
/** Whether the rows are pairs, whose names take a line of their own; a dense chart keeps its. */
const pairs = computed(() => !props.dense && props.rows.some((row) => row.labelEnd))
/** Names of free text on lines of their own, two at most; a dense chart keeps its one line. */
const freeText = computed(() => !props.dense && props.freeText)
/** The ranked categories as an ordered list, and the rows that are not ranked after them. */
const groups = computed(() =>
  [
    { tag: 'ol', rest: false, rows: placed.value.ranked },
    { tag: 'ul', rest: true, rows: placed.value.rest },
  ].filter((group) => group.rows.length),
)

const chart = ref<HTMLElement | null>(null)
/** The rows in the order they stand, ranked first, a row a line (`useMarkWalk`). */
const { markAttrs } = useMarkWalk(chart, () =>
  groups.value.flatMap((group) => group.rows.map((row) => [row.key])),
)
/** A row as a control where it acts, and as the mark of the walk whatever it does. */
const rowAttrs = (row: PlacedRow) => ({ ...lineAttrs(row), ...markAttrs(row.key) })

const ids = useId()
/** The id of a row's value, which describes the row where the row is a control. */
const valueId = (row: PlacedRow) => markPartId(ids, row.key, 'value')
/** The id of a row's name, which describes the row too where its action says a part of it. */
const labelId = (row: PlacedRow) => markPartId(ids, row.key, 'label')
const captionId = (row: PlacedRow) => markPartId(ids, row.key, 'caption')

/**
 * A row that acts is named by what it does, or by its name, and described by its value; one
 * whose action names a part of its name (`actsOnPart`) by its whole name before its value.
 */
function lineAttrs(row: PlacedRow) {
  if (!row.href && !row.actionable) return {}
  const describedBy = row.action && row.actsOnPart ? [labelId(row), valueId(row)] : [valueId(row)]
  if (row.caption) describedBy.push(captionId(row))
  return {
    'href': row.href,
    'type': row.href ? undefined : 'button',
    'aria-label': row.action ?? row.label,
    'aria-describedby': describedBy.join(' '),
  }
}

/**
 * A category in its series' hue, slot 1 by default; a row apart in its neutral, the folded tail
 * in the lighter, work with no value and unknown work in the darker.
 */
function barSlot(row: PlacedRow): SeriesSlot {
  if (row.kind === 'category' || !freeText.value) return row.slot ?? 1
  return row.kind === 'other' ? 'other' : 'apart'
}
/** The row is its own hint's mark where it draws no bar (`data-hint-mark`). */
const lineMark = (row: PlacedRow) => (row.length === null ? '' : undefined)
/** A row as its hint names it: beside its bar's hue where it draws one. */
const rowMark = (row: PlacedRow) => ({
  ...row,
  slot: row.length === null ? undefined : barSlot(row),
})
const barStyle = (length: number) => ({ inlineSize: `${length * 100}%` })

function press(row: PlacedRow, event: MouseEvent) {
  if (row.href) emit('follow', row.key, event)
  else if (row.actionable) emit('select', row.key)
}

/** A middle press on a link opens it elsewhere, and is a press on it all the same. */
function pressAside(row: PlacedRow, event: MouseEvent) {
  if (row.href && event.button === 1) emit('follow', row.key, event)
}
</script>

<template>
  <figure
    ref="chart"
    class="ranked-bars"
    :class="{ 'ranked-dense': dense, 'ranked-pairs': pairs, 'ranked-free': freeText }"
    :aria-label="label"
  >
    <DataEmptyState
      v-if="!rows.length"
      :title="words.empty"
      :description="words.emptyDescription"
      compact
    />
    <div
      v-else
      class="ranked-grid"
    >
      <component
        :is="group.tag"
        v-for="group in groups"
        :key="group.tag"
        class="ranked-list"
        :class="{ 'ranked-rest': group.rest }"
      >
        <li
          v-for="row in group.rows"
          :key="row.key"
          class="ranked-row"
          :data-kind="row.kind"
        >
          <component
            :is="markTag(row, 'div')"
            v-tooltip.detail="namedHint(rowMark(row))"
            class="ranked-line row-state"
            :data-key="row.key"
            :data-hint-mark="lineMark(row)"
            v-bind="rowAttrs(row)"
            @click="(event: MouseEvent) => press(row, event)"
            @auxclick="(event: MouseEvent) => pressAside(row, event)"
          >
            <span
              :id="labelId(row)"
              class="ranked-label"
              :class="{
                'one-line': !freeText,
                'two-lines': freeText && !row.labelEnd,
                'ranked-quiet': row.quiet,
              }"
              ><PairName
                :name="row.label"
                :end="row.labelEnd"
                :runs="row.labelRuns"
                :stacked="freeText"
            /></span>
            <span
              class="ranked-track"
              aria-hidden="true"
            >
              <span
                v-if="row.length !== null"
                class="ranked-bar series-fill"
                :data-slot="barSlot(row)"
                :style="barStyle(row.length)"
                data-hint-mark
              />
            </span>
            <span
              :id="valueId(row)"
              class="ranked-value"
              >{{ row.valueText }}</span
            >
            <span
              v-if="row.caption"
              :id="captionId(row)"
              class="ranked-caption"
              data-part="aggregate"
            >
              {{ row.caption }}
            </span>
          </component>
        </li>
      </component>
    </div>
  </figure>
</template>

<style scoped src="@/shared/ui/seriesFill.css"></style>

<style scoped src="@/shared/ui/rowStates.css"></style>

<style scoped>
.ranked-bars {
  min-width: 0;
  margin: 0;
  container-type: inline-size;
}

/* Three columns every row shares, so a value stands under the value above it however long
   the names are: the name, the bar, and the value as wide as the widest. */
.ranked-grid {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 3fr) auto;
  gap: var(--space-3);
}

.ranked-list {
  display: grid;
  grid-template-columns: subgrid;
  grid-column: 1 / -1;
  padding: 0;
  margin: 0;
  list-style: none;
}

.ranked-row {
  display: grid;
  grid-template-columns: subgrid;
  grid-column: 1 / -1;
}

/* A line of the chart, not a control standing in it: a row that opens something takes the
   same box as one that does not, and the whole of it is what a pointer presses. Its states are
   the model the page's rows share (`rowStates.css`). It draws no ground at rest, so it keeps
   its fill's inset outside the column (`--space-fill-inset`): its name and its bar start on the
   edge the heading over it stands on, and the ground under the pointer reaches past it. Inset
   inside the column, every name stood 8px in from its section's heading. */
.ranked-line {
  display: grid;
  grid-template-columns: subgrid;
  grid-column: 1 / -1;
  align-items: center;
  min-block-size: var(--size-control-inline);
  padding: var(--space-1) var(--space-fill-inset);
  margin-inline: calc(-1 * var(--space-fill-inset));
  border: 0;
  color: var(--color-text);
  font: var(--font-detail);
  text-align: start;

  &:is([type='button'], [href]) {
    cursor: pointer;
  }

  /* A link reads as one by its name, underlined as a name that opens something in a table is. */
  &[href] {
    text-decoration: none;

    & .ranked-label {
      text-decoration: underline;
      text-decoration-color: var(--row-state-underline, var(--color-rule-strong));
      text-underline-offset: var(--space-half);
    }
  }
}

/* Work with no value or unknown work ranked among the categories keeps their quiet ink. */
.ranked-row:is([data-kind='none'], [data-kind='unknown']) .ranked-label {
  color: var(--color-text-tertiary);
}

/* The rows that are not categories read as a note on the breakdown rather than a part of it:
   apart by air, their names in the quiet ink, slanted, their figures with no bar. A row ranked
   among them that names no value says so in the same ink. */
.ranked-rest {
  margin-block-start: var(--space-3);
}

.ranked-rest .ranked-label,
.ranked-label.ranked-quiet {
  color: var(--color-text-tertiary);
  font-style: italic;
}

.ranked-track {
  display: flex;
  align-items: center;
  min-width: 0;
}

/* Thin, square where it grows from and rounded at its end. A bar of nothing draws nothing. The
   row is what the pointer and the keyboard stand on, so the bar of the row they stand on lifts
   (`seriesFill.css`) over the row's band. */
.ranked-bar {
  display: block;
  block-size: var(--space-2);
  border-start-end-radius: 999px;
  border-end-end-radius: 999px;

  .ranked-line:is(:hover, :focus-visible) & {
    background: var(--series-lifted);
  }
}

.ranked-value {
  justify-self: end;
  color: var(--color-text-muted);
  font-variant-numeric: tabular-nums;
  text-align: end;
  white-space: nowrap;
}

.ranked-caption {
  grid-column: 1 / -1;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

/* A narrow container gives the name its own line over the bar and the value. */
@container (width < 26rem) {
  .ranked-grid {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .ranked-label {
    grid-column: 1 / -1;
  }
}

/* So does a chart of pairs, at every width. On one line at 1440 in English, the name's column
   held «claude-opus-5-5» with 13 pixels of the task before it, «V.», and cut the model too: the
   second part needs the room the one-line column gives the whole name. */
.ranked-pairs {
  & .ranked-grid {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  & .ranked-label {
    grid-column: 1 / -1;
  }
}

/* A list of free text, at any width: every name on lines of its own over its bar and its value,
   two lines at most, then an ellipsis. Its start is the reference a task's name begins with, so the
   cut falls in the title after it; a word wider than the line breaks rather than spill. */
.ranked-free {
  & .ranked-grid {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  & .ranked-label {
    grid-column: 1 / -1;
  }

  /* The rows apart close the list under a rule, unranked: a note on the list, not a rank of it. */
  & .ranked-rest {
    padding-block-start: var(--space-2);
    margin-block-start: 0;
    border-block-start: 1px solid var(--color-rule);
  }
}

/* Dense, at any width: the name and the value on one line, the bar a thin line under both. Each
   row lays out its own line, so its value is as wide as its figure and its name has the rest. */
.ranked-dense {
  & .ranked-grid {
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
  }

  & .ranked-line {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: var(--space-half) var(--space-2);
    padding-block: var(--space-half);
  }

  & .ranked-label {
    grid-row: 1;
    grid-column: 1;
  }

  & .ranked-value {
    grid-row: 1;
    grid-column: 2;
  }

  & .ranked-track {
    grid-row: 2;
    grid-column: 1 / -1;
  }

  & .ranked-bar {
    block-size: var(--space-1);
  }
}
</style>
