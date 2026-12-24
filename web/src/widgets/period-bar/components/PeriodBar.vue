<script setup lang="ts" generic="P extends string">
/**
 * The bar over a page read by a period: the choice of the space it is of, which the shell draws in
 * the place the bar keeps for it (`scopeTarget`, `data-period-scope`), so the page has one bar and
 * not two; the periods; the page's filters (the default slot); and what the page says at the
 * line's end (`end`), such as how fresh its figures are and a read of them again. It stays where it
 * is while what is under it scrolls, since it says what everything under it is of. Its words, the
 * periods' names and the days' fields', are one set for every page (`periodMessages`); the filters
 * are the page's.
 *
 * The reader's own period is said on its segment in place of «Custom»: its days, «9–11 Nov», or the
 * name of a span between two moments (`spanName`). A press on the segment, chosen or not, opens its
 * days in a panel over the page (`PeriodDaysPanel`), which is what its chevron and its description
 * say; the arrows, which choose as they walk, open nothing. A second press closes it.
 *
 * The bar is one line wherever it has room for the periods and the line's end, so what stands under
 * it never moves with what the bar holds: the filters take the room the rest leaves, and what they
 * open lies over what is under the bar. A bar with no room for that one line is two rows of one
 * height whatever period is chosen: the periods and the filters, then the line's end.
 *
 * A line with no room for all of that gives up what matters least first, in the order the page
 * names (`order`), and never runs past its end (`useBarRoom`): the words of the buttons (`words`,
 * which the slots hear as `short`), the room between its parts (`gaps`), the end of the name of the
 * reader's own period, whole in its hint (`span`), and between them what the page names of its own
 * (`gave`, which the bar exposes). A line of two rows also gives them up rather than let the filters
 * fall off the periods' row, while that row has room for them short of words. Before all of them it
 * gives up the page's spare parts (`spare`), room kept only where it costs the line nothing else,
 * which it takes back wherever the line still fits with them. A line that runs past its end with all
 * of that given up gives up the one line last,
 * and is the two rows of a narrower bar, which take their words back. A bar narrower than `lineRoom`
 * ems and wider than a phone is two rows from the start, and where the space has no room beside the
 * periods the first row is the space's and the line's end's, the second the periods' and the
 * filters'. News the line may come to say is held
 * while it is fitted (`held`): the page draws its room unseen, so news said moves nothing.
 *
 * On a phone the bar is two rows: the space and the period, which is a list there, then the
 * filters and the line's end. The periods as segments took two lines of their own under the
 * space's, and the bar that stays in place held a fifth of the screen. The list's last row changes
 * the days of a period of the reader's own. The line's end lends its parts to the second row, where
 * the page places them on the bar's grid of four columns.
 *
 * What the page stands under the line (`under`), such as the chips of the filters set, is a row of
 * its own under it.
 *
 * A filter the page could not set says why under the bar (`refused`).
 */
import { computed, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useElementSize } from '@vueuse/core'

import PeriodDaysPanel from '@/widgets/period-bar/components/PeriodDaysPanel.vue'
import { useBarRoom } from '@/widgets/period-bar/composables/useBarRoom.ts'

import { daysWords } from '@/shared/lib/periodDays.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import FieldError from '@/shared/ui/FieldError.vue'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'

const props = withDefaults(
  defineProps<{
    /** The ends of the reader's own period, its days or the moments of a span. */
    from: string
    /** Below this many ems, wider than a phone, the one line has no room whatever is chosen. */
    lineRoom: number
    /** The parts the line gives up, in turn: `words`, `gaps` and `span`, and the page's own. */
    order: readonly string[]
    /** The period chosen; `custom` is the reader's own. */
    period: P
    /** The periods, in the bar's order. */
    periods: readonly P[]
    to: string
    /** The day the read was asked on, the last a custom period can name. */
    today: string
    /** What else changes what the line holds, which it is fitted again for. */
    holds?: readonly unknown[]
    /** Why the last filter asked for was not set; empty otherwise. */
    refused?: string
    /** The name of the reader's own span between two moments; null for a span of days. */
    spanName?: string | null
    /** Room the line keeps only where it still fits with it, by the names the page gives it. */
    spare?: readonly string[]
    /** Whether what the page stands under the line (`under`) holds anything now. */
    under?: boolean
    /** Whether words on the line that may wrap short of room took a second line to stand in. */
    wrapped?: (line: HTMLElement) => boolean
  }>(),
  {
    holds: () => [],
    refused: '',
    spanName: null,
    spare: () => [],
    under: false,
    wrapped: undefined,
  },
)
/** A period chosen, or the days of the reader's own set anew. */
const emit = defineEmits<{
  days: [days: { from: string; to: string }]
  period: [period: P]
}>()

/**
 * What the slots are told: whether the bar is short of room for words, and being fitted, and its
 * width in the root's ems, 0 until it is measured. What a page draws by the width alone stays the
 * same control while the line is fitted, and keeps the focus.
 */
type BarState = { ems: number; held: boolean; short: boolean }
defineSlots<{
  /** The page's filters, which take the room the rest of the line leaves. */
  default?: (state: BarState) => unknown
  /** What stands at the line's end; its last element is what the line must not run past. */
  end?: (state: BarState) => unknown
  /** What stands under the line: a row of its own, on a phone right under the filters. */
  under?: (state: BarState) => unknown
}>()

const { locale, t } = useI18n()
/** The reader's own period in words, once it has both its ends. */
const ownName = computed(() =>
  props.period === 'custom' ? props.spanName || daysWords(props.from, props.to, locale.value) : '',
)
const openHintId = useId()
const options = computed(() =>
  props.periods.map((value) => {
    const label = t(`period.${value}`)
    return value === 'custom'
      ? { value, label: ownName.value || label, describedBy: openHintId, opens: true }
      : { value, label }
  }),
)

const line = useTemplateRef<HTMLElement>('line')
/** Where the shell draws the choice of the space. */
const scopeTarget = useTemplateRef<HTMLElement>('scopeTarget')
const end = useTemplateRef<HTMLElement>('end')

/** A width in the root's ems, as the bar's container queries count it. */
function ems(width: number) {
  const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
  return width / rem
}

/** Up to this many ems the scope stands on a row over the periods (the styles below). */
const SCOPE_ROOM = 44

const bar = useTemplateRef<HTMLElement>('bar')
const { width: barWidth } = useElementSize(bar)
/** Whether the bar has a phone's rows, as its container query says (`width <= 30rem`). */
const wide = computed(() => ems(barWidth.value))
const phone = computed(() => wide.value > 0 && wide.value <= 30)

/** The filters short of words with the gap before them, in ems: with less they take their own row. */
const FILTERS_ROOM = 5
/** What the name of the reader's own period is cut to, in ems (`period-bar-cut`). */
const NAME_CUT = 5.5

/** Whether the filters fell off the periods' row, which has room for them short of words. */
function filtersFell(row: HTMLElement) {
  const periods = row.querySelector('.period-bar-periods')?.getBoundingClientRect()
  const filters = row.querySelector('.period-bar-lead')?.nextElementSibling
  if (!periods || !filters || filters === end.value || phone.value) return false
  const name = row.querySelector('.period-bar-periods .segmented-option.opens > .segmented-words')
  const cut = Math.max(0, ems(name?.getBoundingClientRect().width ?? 0) - NAME_CUT)
  const left = ems(row.getBoundingClientRect().right - periods.right)
  return filters.getBoundingClientRect().top >= periods.bottom && left + cut >= FILTERS_ROOM
}

const room = useBarRoom({
  line,
  last: () => end.value?.lastElementChild as HTMLElement | null | undefined,
  wrapped: () =>
    line.value !== null && (filtersFell(line.value) || (props.wrapped?.(line.value) ?? false)),
  order: () => props.order,
  spare: () => props.spare,
  observed: [line, scopeTarget],
  narrow: () => {
    const wide = ems(line.value?.getBoundingClientRect().width ?? 0)
    return wide > 30 && wide < Math.max(SCOPE_ROOM, props.lineRoom)
  },
  holds: [() => [props.period, ownName.value], () => props.holds, locale],
})

/**
 * Whether the bar says its buttons by their icons: on a phone, or on a line that had to give their
 * words up.
 */
const short = computed(() => phone.value || room.gave('words'))
/** Whether the room between the parts narrowed, and the name of the reader's own period is cut. */
const tight = computed(() => room.gave('gaps'))
const nameCut = computed(() => room.gave('span'))
/** Whether the bar is two rows: too narrow for one line, or with no room for it after all. */
const twoRows = room.rows
/** Whether the line is being fitted, news holding its room unseen. */
const held = room.holding

const state = computed<BarState>(() => ({
  ems: wide.value,
  held: held.value,
  short: short.value,
}))

/** The row of a phone's list that opens the days of the reader's own period, chosen already. */
const CHANGE_DAYS = 'change-days'
const listed = computed(() =>
  props.period === 'custom'
    ? [...options.value, { value: CHANGE_DAYS, label: t('period.change') }]
    : options.value,
)
function choosePeriod(value: string) {
  const chosen = props.periods.find((period) => period === value)
  if (chosen) emit('period', chosen)
}

/** What the panel of the reader's own days stands under; null while it is closed. */
const daysUnder = shallowRef<HTMLElement | null>(null)
function closeDays(back: boolean) {
  const control = daysUnder.value
  daysUnder.value = null
  if (back) placeFocus(control)
}
const ownDays = computed(() => props.period === 'custom')
watch([ownDays, phone], ([own], [, wasPhone]) => {
  if (!own || wasPhone !== phone.value) closeDays(false)
})
function pressPeriod(value: string, segment: HTMLElement) {
  daysUnder.value = value === 'custom' && !daysUnder.value ? segment : null
}
/** The list hands its focus on to the panel, once it has gone itself. */
const list = useTemplateRef<{ control: () => HTMLElement | undefined }>('list')
function chooseListed(value: string) {
  choosePeriod(value)
  if (value !== 'custom' && value !== CHANGE_DAYS) return
  setTimeout(() => {
    daysUnder.value = list.value?.control() ?? null
  })
}

/** Whether the line has given up a part, by its name in `order`. */
defineExpose({ gave: room.gave, scopeTarget })
</script>

<template>
  <div
    ref="bar"
    class="period-bar"
    :class="{
      'period-bar-cut': nameCut,
      'period-bar-tight': tight,
      'period-bar-rows': twoRows,
      'period-bar-under': under,
    }"
  >
    <div
      ref="line"
      class="period-bar-line"
    >
      <div class="period-bar-lead">
        <div
          ref="scopeTarget"
          class="period-bar-scope"
          data-period-scope
        />
        <ChoiceSelect
          v-if="phone"
          ref="list"
          class="period-bar-periods"
          :label="t('period.label')"
          :model-value="period"
          :options="listed"
          @update:model-value="chooseListed"
        />
        <template v-else>
          <SegmentedControl
            class="period-bar-periods"
            size="compact"
            :label="t('period.label')"
            :model-value="period"
            :options="options"
            wrap
            @press="pressPeriod"
            @update:model-value="choosePeriod"
          />
          <span
            :id="openHintId"
            hidden
            >{{ t('period.opens') }}</span
          >
        </template>
        <PeriodDaysPanel
          v-if="ownDays && daysUnder && line"
          :anchor="daysUnder"
          :from="from"
          :room="line"
          :to="to"
          :today="today"
          @close="closeDays"
          @days="(next) => emit('days', next)"
        />
      </div>
      <slot v-bind="state" />
      <div
        ref="end"
        class="period-bar-end"
      >
        <slot
          name="end"
          v-bind="state"
        />
      </div>
      <slot
        v-if="phone"
        name="under"
        v-bind="state"
      />
    </div>
    <slot
      v-if="!phone"
      name="under"
      v-bind="state"
    />
    <FieldError
      v-if="refused"
      role="alert"
    >
      {{ refused }}
    </FieldError>
  </div>
</template>

<style scoped>
/* Over what is under it, so what the filters open stands over that too. */
.period-bar {
  --space-bar-gap: var(--space-4);

  position: relative;
  z-index: 1;
  display: grid;
  gap: var(--space-3);
  min-width: 0;
  container-type: inline-size;
}

/* What stands under the line, and a refusal under that, stand as far apart from it as the Work
   bar's row from its line: a row away, the chips of a filter set read as the page's, not the
   bar's. */
.period-bar-under {
  gap: var(--space-2);
}

/* The periods, the filters and the line's end on one line: the filters take the room
   the rest leaves and give it up first, and then the line gives up its words and the room between
   its parts (`useBarRoom`). A bar with no room for it is two rows (below). */
.period-bar-line {
  position: relative;
  display: flex;
  gap: var(--space-2) var(--space-bar-gap);
  align-items: center;
  min-width: 0;
}

/* The space and the period: parts of the line, and on a phone a row of their own (below). */
.period-bar-lead {
  display: contents;
}

.period-bar-periods {
  flex: none;
}

/* The space the page is of, before the period it is of: the shell's button. Its row is kept until
   the button comes, so nothing under the bar moves when it does. It takes no part in fitting the
   line: the bar's width alone says whether it has whole words or the key, and it stands one gap
   from the periods whatever the line gave up. So the periods keep their place under the pointer
   that chooses one of them. */
.period-bar-scope {
  display: flex;
  flex: none;
  min-inline-size: 0;
  max-inline-size: 18rem;
  min-block-size: var(--size-control-height);
  margin-inline-end: calc(var(--space-2) - var(--space-bar-gap));

  .period-bar-tight & {
    margin-inline-end: 0;
  }
}

/* Under this the line has room for one name alone: the space's key, or the project's where the
   page is narrowed to one. Narrower still, a page whose line holds more says how wide that name
   may be (`--size-scope-short`). */
@container (width <= 70rem) {
  .period-bar-scope {
    --scope-short: inline;
    --scope-whole: none;
    --space-compact-button-inset: var(--space-2);

    max-inline-size: 11rem;
  }
}

@container (width <= 60rem) {
  .period-bar-scope {
    max-inline-size: var(--size-scope-short, 11rem);
  }
}

/* The periods of a line of that width stand closer to their words, and its parts closer to each
   other: with the room of a wider line the reader's own named by its days took the line to two
   rows, or the filter off the periods' row, and the page moved down as it was chosen. */
@container (30rem < width <= 70rem) {
  .period-bar-line {
    --space-bar-gap: var(--space-3);

    & .period-bar-periods {
      --space-segment-inset: var(--space-2);
    }
  }
}

/* So narrow a bar has room for half of a name that runs from one day to another. */
@container (30rem < width <= 44rem) {
  .period-bar-line .period-bar-periods {
    --segmented-opens-words: 8.5rem;
  }
}

/* The last a line gives up: the end of the name of the reader's own period, whole in its hint. */
.period-bar-cut .period-bar-line .period-bar-periods {
  --segmented-opens-words: 5.5rem;
}

/* No room beside the periods and the filter: a row over them, in whole words. */
@container (width <= 44rem) {
  .period-bar-scope {
    --scope-short: none;
    --scope-whole: inline;
    --space-compact-button-inset: var(--space-3);

    max-inline-size: none;
    margin-inline-end: 0;
  }
}

.period-bar-end {
  display: flex;
  flex: 0 1 auto;
  gap: var(--space-2) var(--space-bar-gap);
  align-items: center;
  min-width: 0;
  margin-inline-start: auto;
}

/* Two rows (`period-bar-rows`, `useBarRoom`): the periods and the filters, then the line's end. A
   bar too narrow for the one line is two rows from the start, whatever period is chosen, or a row
   wrapped when a part came and moved everything under the bar down. A wider bar is two rows only when its one line, with every other part given
   up, still runs past its end. A bar that has room for the one line stays one line.

   The second row never wraps again, news said on it included: it gives way as the one line does,
   so nothing under the bar moves. Pressed past its room it runs past its end, where the room it
   gives way by is measured, and not past its start. Wider than a phone (below), the two rows are
   the line wrapped at a break of no height (`::before`) before the second row's parts, which
   carry the room between the rows themselves, so the break does not add that room twice. */
@container (width > 30rem) {
  .period-bar-rows .period-bar-line {
    flex-wrap: wrap;
    row-gap: 0;

    &::before {
      content: '';
      flex-basis: 100%;
      order: 1;
    }

    & > .period-bar-end {
      order: 1;
      margin-block-start: var(--space-2);
    }
  }

  .period-bar-rows .period-bar-end {
    flex: 1 1 0;
    justify-content: safe flex-end;
  }
}

/* The space over the periods shares its row with the line's end, which gives way to nothing: the
   space's name does. With a row for each the bar was three, the first and the last mostly air. */
@container (30rem < width <= 44rem) {
  .period-bar-scope {
    flex: 0 1 auto;
    order: -1;
    margin-block-end: var(--space-2);
  }

  .period-bar-rows .period-bar-line {
    &::before {
      order: 0;
    }

    & > .period-bar-end {
      flex: 1 0 auto;
      order: -1;
      margin-block: 0 var(--space-2);
    }
  }
}

/* A phone: the space and the period on one row, the filters and the line's end on the row under
   it. The first row shares no column with the second: news said there took 71px of the space's
   name at 320px. That name gives way to the period, which is as wide as its words. The
   line's end lends the second row its parts, which the page places on the four columns: the first
   as wide as its row leaves it, the three after it as wide as what stands in them. */
@container (width <= 30rem) {
  /* The words of a field in the bar start at one inset on every page, less than a wide bar's. */
  .period-bar-line {
    --space-text-input-inline: var(--space-2);

    display: grid;
    grid-template-columns: minmax(min-content, 1fr) auto auto auto;
    gap: var(--space-2);
  }

  .period-bar-end {
    display: contents;
  }

  .period-bar-lead {
    display: flex;
    grid-area: 1 / 1 / 2 / -1;
    gap: var(--space-2);
    align-items: center;
    min-inline-size: 0;
  }

  .period-bar-scope {
    flex: 1 1 0;
  }
}

/* A line that gave up everything else narrows the room between its parts. */
.period-bar-tight :is(.period-bar-line, .period-bar-end) {
  column-gap: var(--space-2);
}

/* A phone's rows already part their parts by that narrow gap; giving it up, they narrow it again,
   which news said beside the filter and the line's end needs. */
@container (width <= 30rem) {
  .period-bar-tight .period-bar-line {
    column-gap: var(--space-1);
  }
}
</style>
