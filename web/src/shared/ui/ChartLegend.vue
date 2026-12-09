<script setup lang="ts">
/**
 * Which hue is which series, in words: each series' name beside a swatch of its hue, in the
 * stack's order. A series that is a state draws its swatch in its tone and its shape as its marks
 * stand: whole, an outline where it is bare, and the swatch's lower half where it stands low in a
 * timeline's lane (`height`), so the legend says what a mark's height says, not its colour alone. A chart of two series or more carries one, so a series is never told apart by
 * its hue alone; one series needs none, since the chart's title already says what it is, and the
 * legend names no lone series whatever keys it still carries (`named`). A chart
 * that hatches a period still running names the hatch after the series (`hatch`), beside a
 * hatched swatch, so the texture never has to be guessed; and a chart that marks a period it is
 * compared with names that mark after them (`outline`), beside a short line in the ink the plot
 * draws it in at the height that period reached; a chart that marks a change at a period's start
 * names that line last (`change`), beside a short upright line in the ink the plot draws it in,
 * so the line up the plot is read without a hint. None is a series: each is a key of a mark
 * (`chart-mark`, `data-mark`), never a `chart-key` with a series' key, so whatever reads the series
 * reads them alone and no series' key can meet a mark's. The hatch's key and the change's, with
 * nothing to add, say their name whole while it is cut, as an entry with no hint of its own does.
 *
 * The outline and the change are layers a chart draws beside its data, and their keys are
 * toggles: a press, by the pointer or by Enter or Space, turns that layer off on every chart that
 * draws it, and the next turns it on again, a choice kept on this computer (`LayerKey`,
 * `chartLayersStore`). The key stays in the legend either way, pressed while its layer shows
 * (`aria-pressed`), and off, its swatch faint and its name in the tertiary ink struck through, so
 * it says its state by more than a tone and is there to turn the layer back on; the chart says
 * nothing else of it. A layer the chart lacks because its read is under way or failed keeps its
 * key's room, unseen and out of reach (`unseen`), so nothing under the legend moves when a later
 * read brings it: dropped, the legend could stand a line shorter and the read that landed, or the
 * retry, moved the page under it. The hatch's key does not act: the hatch is no layer but how a
 * period still running is drawn, and the series are the data itself, which always shows, so a
 * column's sum never disagrees with the figures beside it.
 *
 * A legend given a figure for its entries (`figures`), as a ring's is, lists down, an entry a
 * line, each figure at the end of its line in the quiet ink, ending where the others end: a
 * column of numbers to read down beside the names. A name too long to stand beside its figure
 * takes its line alone and the figure the line under it, still at the end, as a ranked row's name
 * takes a line of its own over its bar in a narrow chart (`RankedBars`): beside its figure in a
 * ring's column at 1440 pixels, «Запись в кэш, 5 мин» and «Запись в кэш, 1 ч» were cut to «Зап…»
 * and «Запи…», which no reader could tell apart.
 *
 * A name takes one line, as wide as the legend at most, and ends in an ellipsis where it is cut; it
 * is cut from its end, so the start that tells it apart, a task's reference, stays. A pair's first
 * part gives way instead and its end, the model a task was split by, stays whole (`PairName`). The
 * entry's hint says it whole while it is cut, or, where the entry has no hint of its own, is the
 * name whole over the cut one. Broken wherever a letter fell, a task's title took two lines an
 * entry and a session's title four, «Valkama: проектирова / ние системы агентов».
 *
 * An entry is a mark of its chart: its hint says what the name does not (`hints`, by series key,
 * `outline` for the mark of the period compared with), under its name beside its swatch where the
 * caller draws it so (`markHints.ts`). It names a series rather than standing for a value, so it
 * is no plot mark: the legend declares itself (`data-hint-list="legend"`), and the hint stands
 * under the whole legend at the entry's start, clear of every entry a reader reads it against,
 * letting the pointer through to the plot (`hintPlacement.ts`). A series that acts (`MarkAction`) is
 * pressed here as on its segments: a link sent out as `follow` with the press, a button as
 * `select` with its key. The other series only show. An entry named by what it does is described
 * by its whole name where that names a part of it, as a pair's names its first value. The pointer
 * or the keyboard standing on an entry is sent out as `point` with its key, and leaving it as
 * `point` with none, so the chart can lift the entry's marks.
 *
 * The series and the layers' keys are one stop for Tab, a series that acts and one that only shows
 * alike, walked with the arrows, Home and End in the legend's order (`useMarkWalk`); a key whose
 * room is held unseen is not among them. The hatch's key, which says nothing but its name, is no
 * mark of the walk: a stop only while its name is cut (`cutTextStops`). Each series that only
 * showed was out of the keyboard's reach, its hint with it, and each that acted was a stop of its
 * own.
 *
 * What a reader of the page selects it by: the list declares itself (`data-hint-list="legend"`),
 * and each line is an item of it. A series' key carries the series' key (`data-series`), its
 * swatch the slot of its hue (`data-slot`), its tone (`data-tone`) and, standing low, its height
 * (`data-height="low"`); a mark's key carries its mark (`data-mark`, `hatch`,
 * `outline` or `change`), and a layer's key, a button, whether its layer shows (`aria-pressed`);
 * the line of a key whose room is held unseen is `data-unseen`.
 * In either, the name is `data-part="name"`, and the figure at a line's end `data-part="figure"`.
 */
import { computed, ref, useId } from 'vue'

import type { PeriodLayer, PeriodSeries } from '@/shared/ui/chartGeometry.ts'
import { markPartId, markTag, markType } from '@/shared/ui/chartGeometry.ts'
import LayerKey from '@/shared/ui/LayerKey.vue'
import PairName from '@/shared/ui/PairName.vue'
import type { TooltipValue } from '@/shared/ui/tooltipAnchors.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import { useMarkWalk } from '@/shared/ui/useMarkWalk.ts'

const props = defineProps<{
  series: readonly PeriodSeries[]
  /** The name of the line of a change at a period's start, when the chart draws one. */
  change?: string
  /** The figure each entry gives at the end of its line, by series key; none for a legend of names. */
  figures?: ReadonlyMap<string, string>
  /** The name of the hatch, while the chart draws a period still running. */
  hatch?: string
  /** What each entry says in its hint, by series key; `outline` for the period compared with. */
  hints?: ReadonlyMap<string, TooltipValue>
  /** The name of the mark of the period compared with, when the chart draws one. */
  outline?: string
  /** The name of the line under a mark whose part may still change, when the chart draws one. */
  underline?: string
  /**
   * The layers whose keys, named above, keep their room unseen: their read is under way or
   * failed.
   */
  unseen?: readonly PeriodLayer[]
}>()

const emit = defineEmits<{
  follow: [key: string, press: MouseEvent]
  point: [key: string | null]
  select: [key: string]
}>()

/**
 * The series the legend names. A lone one is named by its chart's title, so a legend of names keys
 * only its chart's marks; a ring's legend gives each part's figure (`figures`), which the title
 * does not, so it lists a lone part too.
 */
const named = computed(() => (props.series.length > 1 || props.figures ? props.series : []))

function press(one: PeriodSeries, event: MouseEvent) {
  if (one.href) emit('follow', one.key, event)
  else if (one.actionable) emit('select', one.key)
}

/** A middle press on a link opens it elsewhere, and is a press on it all the same. */
function pressAside(one: PeriodSeries, event: MouseEvent) {
  if (one.href && event.button === 1) emit('follow', one.key, event)
}

const ids = useId()
/** The id of an entry's name, which describes the entry where its action says a part of it. */
const nameId = (one: PeriodSeries) => markPartId(ids, one.key, 'name')

/**
 * An entry that acts is named by what it does, where it says so, else by its name; where what it
 * does names a part of its name only (`actsOnPart`), the whole name describes it.
 */
const keyAttrs = (one: PeriodSeries) =>
  one.href || one.actionable
    ? {
        'href': one.href,
        'type': markType(one),
        'aria-label': one.action,
        'aria-describedby': one.action && one.actsOnPart ? nameId(one) : undefined,
      }
    : {}

/**
 * What an entry says that its name does not, by its series' key; with nothing to say, its name
 * whole while it is cut.
 */
function hintOf(key: string): TooltipValue {
  const hint = props.hints?.get(key)
  if (hint !== undefined) return hint
  const words =
    key === 'outline' ? props.outline : props.series.find((one) => one.key === key)?.label
  return { text: null, words }
}
/**
 * Whether a layer's key keeps its room unseen, as the hook a reader selects it by: absent rather
 * than false on a key that shows, so the hook marks the held keys alone.
 */
const unseenOf = (layer: PeriodLayer) => props.unseen?.includes(layer) || undefined
/** The figure an entry gives at the end of its line; none in a legend of names. */
const figureOf = (key: string) => props.figures?.get(key)

/** A series' key and a mark's never meet as the walk's keys: each says which it is. */
const seriesWalk = (key: string) => `series:${key}`
const markWalk = (mark: PeriodLayer) => `mark:${mark}`
const legend = ref<HTMLElement | null>(null)
/** Every entry the legend shows, in its order, an entry a line; none whose room is held unseen. */
const { markAttrs } = useMarkWalk(legend, () => [
  ...named.value.map((one) => [seriesWalk(one.key)]),
  ...(props.outline && !unseenOf('outline') ? [[markWalk('outline')]] : []),
  ...(props.change && !unseenOf('change') ? [[markWalk('change')]] : []),
])
/** A layer's key as a mark of the walk, unless its room is held unseen. */
const layerAttrs = (layer: PeriodLayer) => (unseenOf(layer) ? {} : markAttrs(markWalk(layer)))
/** A series' entry as a control where it acts, and as the mark of the walk whatever it does. */
const entryAttrs = (one: PeriodSeries) => ({ ...keyAttrs(one), ...markAttrs(seriesWalk(one.key)) })
</script>

<template>
  <ul
    ref="legend"
    class="chart-legend"
    data-hint-list="legend"
    :class="{ 'chart-legend-figures': figures }"
  >
    <li
      v-for="one in named"
      :key="one.key"
      class="chart-entry"
      @pointerenter="emit('point', one.key)"
      @pointerleave="emit('point', null)"
      @focusin="emit('point', one.key)"
      @focusout="emit('point', null)"
    >
      <component
        :is="markTag(one, 'span')"
        v-tooltip.detail="hintOf(one.key)"
        class="chart-key"
        :data-series="one.key"
        v-bind="entryAttrs(one)"
        @click="(event: MouseEvent) => press(one, event)"
        @auxclick="(event: MouseEvent) => pressAside(one, event)"
      >
        <span
          class="chart-swatch series-fill"
          aria-hidden="true"
          :data-height="one.height"
          :data-slot="one.slot"
          :data-tone="one.tone"
        />
        <span
          :id="nameId(one)"
          class="chart-key-name one-line"
          data-part="name"
          ><PairName
            :name="one.label"
            :end="one.labelEnd"
            :runs="one.labelRuns"
        /></span>
      </component>
      <span
        v-if="figureOf(one.key)"
        class="chart-figure"
        data-part="figure"
        >{{ figureOf(one.key) }}</span
      >
    </li>
    <li
      v-if="hatch"
      class="chart-entry chart-entry-mark"
    >
      <span
        v-tooltip.clipped="hatch"
        class="chart-mark"
        data-mark="hatch"
      >
        <span
          class="chart-hatch hatched"
          aria-hidden="true"
        />
        <span
          class="chart-mark-name one-line"
          data-part="name"
          >{{ hatch }}</span
        >
      </span>
    </li>
    <li
      v-if="underline"
      class="chart-entry chart-entry-mark"
    >
      <span
        v-tooltip.clipped="underline"
        class="chart-mark"
        data-mark="underline"
      >
        <span
          class="chart-underline"
          aria-hidden="true"
        />
        <span
          class="chart-mark-name one-line"
          data-part="name"
          >{{ underline }}</span
        >
      </span>
    </li>
    <li
      v-if="outline"
      class="chart-entry chart-entry-mark"
      :data-unseen="unseenOf('outline')"
    >
      <LayerKey
        v-tooltip.detail="hintOf('outline')"
        class="chart-mark"
        layer="outline"
        data-mark="outline"
        v-bind="layerAttrs('outline')"
      >
        <span
          class="chart-outline"
          aria-hidden="true"
        />
        <span
          class="chart-mark-name one-line"
          data-part="name"
          >{{ outline }}</span
        >
      </LayerKey>
    </li>
    <li
      v-if="change"
      class="chart-entry chart-entry-mark"
      :data-unseen="unseenOf('change')"
    >
      <LayerKey
        v-tooltip.clipped="change"
        class="chart-mark"
        layer="change"
        data-mark="change"
        v-bind="layerAttrs('change')"
      >
        <span
          class="chart-change"
          aria-hidden="true"
        />
        <span
          class="chart-mark-name one-line"
          data-part="name"
          >{{ change }}</span
        >
      </LayerKey>
    </li>
  </ul>
</template>

<style scoped src="@/shared/ui/seriesFill.css"></style>

<style scoped src="@/shared/ui/hatch.css"></style>

<style scoped>
/* The lines step 24 pixels, the target WCAG 2.5.8 asks, with no gap between them: every key fills
   its line, so one that acts is pressed across all 24 and never reaches into the next line's. The
   legend is as wide as its host gives it and asks no width of its own: a name kept to one line
   would otherwise widen the column it stands in to its whole length, past the page's edge. */
.chart-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--space-4);
  padding: 0;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  list-style: none;
  contain: inline-size;
}

.chart-entry {
  display: flex;
  min-width: 0;
  max-inline-size: 100%;
  min-block-size: var(--space-6);
}

/* A layer's key whose read is under way or failed keeps its room: unseen, so no pointer, Tab or
   screen reader reaches it. */
.chart-entry[data-unseen] {
  visibility: hidden;
}

/* Given figures, the legend reads down, an entry a line, its figure at the line's end; a name
   that does not fit beside its figure has its line alone, the 24 pixels its key fills, and the
   figure goes under it, at the end where the others end. */
.chart-legend-figures {
  flex-flow: column nowrap;

  & .chart-entry {
    flex-wrap: wrap;
    column-gap: var(--space-3);
    justify-content: space-between;
  }

  & .chart-key {
    min-block-size: var(--space-6);
  }
}

.chart-figure {
  flex: none;
  align-self: center;
  max-inline-size: 100%;
  margin-inline-start: auto;
  font-variant-numeric: tabular-nums;
  text-align: end;
  white-space: normal;
}

/* An entry that acts is a line of the legend, not a control standing in it: the same box and
   words as one that does not, with the pointer's hand. A button takes no control's row height:
   «No task», which acts only as one, stood 40 pixels tall among the 17 of its neighbours' links. */
.chart-key,
.chart-mark {
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
  min-block-size: 0;
  padding: 0;
  border: 0;
  color: inherit;
  font: inherit;
  text-align: start;
  text-decoration: none;
  background: none;

  &:is([type='button'], [href]) {
    cursor: pointer;

    &:hover .chart-key-name {
      text-decoration: underline;
    }
  }
}

.chart-key-name,
.chart-mark-name {
  flex: 0 1 auto;
}

/* The tick of the period compared with, as the plot draws it: a short line, an edge in the
   text's main ink that a forced palette inks with the text. */
.chart-outline {
  flex: none;
  inline-size: var(--space-3);
  border-block-start: var(--space-half) solid currentcolor;
  color: var(--color-text);
  opacity: var(--layer-key-swatch-opacity, 1);
}

/* The hair under a mark whose part may still change, as a lane draws it (`TimelineLane`): a
   short bar of the text's ink at the swatch's foot, a forced palette's ink there. */
.chart-underline {
  flex: none;
  align-self: end;
  inline-size: var(--space-3);
  block-size: var(--space-half);
  margin-block-end: var(--space-1);
  background: var(--color-text);

  @media (forced-colors: active) {
    background: CanvasText;
    forced-color-adjust: none;
  }
}

/* The line of a change at a period's start, as the plot draws it (`periodPlot.css`): a hair
   upright in the tertiary ink, a forced palette's ink there. */
.chart-change {
  flex: none;
  inline-size: var(--space-hair);
  block-size: var(--space-3);
  background: var(--color-text-tertiary);
  opacity: var(--layer-key-swatch-opacity, 1);

  @media (forced-colors: active) {
    background: CanvasText;
    forced-color-adjust: none;
  }
}

.chart-swatch,
.chart-hatch {
  flex: none;
  inline-size: var(--space-3);
  block-size: var(--space-3);
  border-radius: calc(var(--radius-status) / 2);
}

/* A state that stands low in its lane: the swatch's lower half, on the foot of a whole one. */
.chart-swatch[data-height='low'] {
  block-size: calc(var(--space-3) / 2);
  margin-block-start: calc(var(--space-3) / 2);
}

/* The hatch a period still running is drawn with, on no hue of its own: the quiet ink, which a
   forced palette paints in its ink, keeping the mask. */
.chart-hatch {
  background: var(--color-text-muted);

  @media (forced-colors: active) {
    background: CanvasText;
    forced-color-adjust: none;
  }
}
</style>
