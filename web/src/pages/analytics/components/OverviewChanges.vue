<script setup lang="ts">
/**
 * What the period's change from the period before is made of, right under the figures that say how
 * much it was: the whole change, then the projects, the models and the tasks that moved most
 * (`explainChange`), in that order, since a project says where the growth went and a task only one
 * piece of it. Each dimension names up to three values, one to a line, with the amount in the
 * measure's own units, «+6 h 11 min», and then «The rest» with what is left, so a dimension's lines
 * add up to the whole change. Named task by task, three new tasks explained a third of a week's
 * growth, each beside «Nothing before», and no line said where the rest of it was. A project's
 * scope has no line by project.
 *
 * Where the whole change is not known — a cost with tokens left out, accounts whose work before
 * nothing places — there is neither a whole nor a rest, and a line under the block says that some
 * work lacks comparable measurements.
 *
 * A name cut at its column's edge is whole in the line's hint, under the pointer and in the
 * keyboard's focus. A line acts as a bar of the breakdown does (`useLineActions`): pressed, it
 * opens the value's side panel, sent out as `inspect` — a task's is a link to its card as well,
 * which a press with a modifier or the middle button opens elsewhere — and a value the read cannot
 * filter by is a line. The columns keep the height of their lines while they are read, with the
 * outline of the lines in them, so nothing under them moves when they land. With no period before read, the block says so with the page's own
 * way to read it again, and a dimension that could not be read says so in its column.
 *
 * What a reader of the page selects by: a dimension's column is `data-changed`, a line's way of
 * change `data-way`, and the rest's line `data-part="rest"`.
 */
import { computed } from 'vue'
import { Translation, useI18n } from 'vue-i18n'

import { useLineActions } from '@/pages/analytics/composables/useLineActions.ts'
import { useOverviewWords } from '@/pages/analytics/composables/useOverviewWords.ts'
import { useHeadingUnder } from '@/pages/analytics/composables/usePanelOutline.ts'
import type { BeforeRead } from '@/pages/analytics/composables/usePeriodBefore.ts'
import { useSpendingWords } from '@/pages/analytics/composables/useSpendingWords.ts'
import type { TopRead } from '@/pages/analytics/composables/useTopValues.ts'
import { explainChange, periodChange } from '@/pages/analytics/utils/overviewFigures.ts'
import type { MovedLine } from '@/pages/analytics/utils/overviewFigures.ts'
import { comparedLines } from '@/pages/analytics/utils/usageFigures.ts'

import type { Measure } from '@/shared/api/analyticsAddress.ts'
import type { Usage, UsageRow } from '@/shared/api/analyticsApi.ts'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import { vTextRuns } from '@/shared/ui/textRuns.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import WaitPlace from '@/shared/ui/wait/WaitPlace.vue'

/** The dimensions a change is explained by, beside the tasks of the answer itself. */
type ReadBy = 'model' | 'project'
type ChangedBy = ReadBy | 'work_item'

const props = defineProps<{
  /** The period before by project and by model. */
  before: Record<ReadBy, BeforeRead>
  measure: Measure
  /** The period by project and by model; a dimension left out has no column. */
  now: Partial<Record<ReadBy, TopRead>>
  /** Whether the page is scoped to one project, which leaves the projects out. */
  projectScoped: boolean
  /** An answer by task, beside the period before. */
  usage: Usage
}>()
/** Read the answer again, for a period before that could not be read; a value pressed. */
const emit = defineEmits<{
  inspect: [dimension: ChangedBy, value: string | null, label: string]
  retry: []
}>()

const { locale, t } = useI18n()
const words = useSpendingWords()
const overviewWords = useOverviewWords()
const actions = useLineActions()
/** The block's heading one under the level it stands in, and each dimension's one under that. */
const headingAs = useHeadingUnder()
const dimensionAs = useHeadingUnder(2)

const comparison = computed(() => props.usage.comparison)
const period = computed(() =>
  comparison.value ? words.period(comparison.value.period.from, comparison.value.period.to) : '',
)
const label = computed(() =>
  period.value ? t('analytics.overview.changes.label', { period: period.value }) : undefined,
)
/** What the block compares and with what; the bare word where the period before was not read. */
const compared = computed(() =>
  period.value
    ? t('analytics.overview.changes.against', {
        measure: words.measure(props.measure),
        period: period.value,
      })
    : t('analytics.overview.changes.title'),
)
const measured = computed(() => words.measure(props.measure))
const whole = computed(() => periodChange(props.usage, props.measure))
const wholeText = computed(() =>
  whole.value === null ? null : overviewWords.movedBy(props.measure, whole.value),
)

interface Rows {
  before: readonly UsageRow[]
  now: readonly UsageRow[]
  unplaced: readonly UsageRow[] | null
}

/** The rows of a dimension in both periods, or that one of them is being read or could not be. */
function rowsOf(by: ChangedBy): Rows | 'failed' | 'loading' {
  if (by === 'work_item') {
    const before = comparison.value
    return before
      ? { now: props.usage.rows, before: before.rows, unplaced: before.unplaced?.rows ?? null }
      : 'failed'
  }
  const now = props.now[by] ?? 'loading'
  const before = props.before[by]
  if (now === 'failed' || before === 'failed') return 'failed'
  if (now === 'loading' || before === 'loading') return 'loading'
  return { now, before: before.rows, unplaced: before.unplaced?.rows ?? null }
}

/** A dimension's column: its values that moved most and the rest, or what its read stands at. */
function columnOf(by: ChangedBy) {
  const rows = rowsOf(by)
  const heading = overviewWords.cardTitle(by)
  const blank = { by, heading, lines: [], rest: '', partial: false }
  if (rows === 'loading') return { ...blank, state: 'loading' as const, busy: true }
  if (rows === 'failed') return { ...blank, state: 'failed' as const, busy: false }
  const compared = comparedLines({
    locale: locale.value,
    before: rows.before,
    unplaced: rows.unplaced,
    dimension: by,
    measure: props.measure,
    rows: rows.now,
    name: (value) => words.valueLabel(by, value),
  })
  const partial = compared.some(
    ({ change }) => change?.direction === 'absent' || change?.direction === 'unplaced',
  )
  const { moved, rest } = explainChange(compared, props.measure, partial ? null : whole.value)
  // Where a value has no figure on a side, no line says that nothing moved.
  const nothing = partial || whole.value === null ? ('unknown' as const) : ('still' as const)
  return {
    ...blank,
    state: moved.length ? ('moved' as const) : nothing,
    busy: false,
    lines: moved.map((one) => said(by, one)),
    rest: rest ? overviewWords.movedBy(props.measure, rest) : '',
    partial,
  }
}

/** A line as the block says it: its name, the amount, and what pressing it does. */
function said(by: ChangedBy, one: MovedLine) {
  const { value } = one.line
  const name = words.valueLabel(by, value)
  const href = actions.taskLink(by, value)?.href
  const inspects = actions.inspectsTo(by, value) !== undefined
  return {
    key: one.line.key,
    value,
    name,
    runs: words.valueRuns(by, value),
    amount: overviewWords.movedBy(props.measure, one.by),
    way: one.by > 0 ? 'up' : 'down',
    href,
    tag: tagOf(href, inspects),
    type: href || !inspects ? undefined : 'button',
    action: inspects ? actions.inspectName(name) : undefined,
  }
}
type SaidLine = ReturnType<typeof said>

/** A task with a card is its link, a value with a panel its button, and any other neither. */
function tagOf(href: string | undefined, inspects: boolean) {
  if (href) return 'a'
  return inspects ? 'button' : 'div'
}

const columns = computed(() =>
  (['project', 'model', 'work_item'] as const)
    .filter((by) => !(props.projectScoped && by === 'project'))
    .map((by) => columnOf(by)),
)
const partial = computed(
  () =>
    comparison.value !== null && (whole.value === null || columns.value.some((one) => one.partial)),
)

/** An entry pressed to open its value's side panel. */
function inspect(by: ChangedBy, line: SaidLine) {
  const value = actions.inspectsTo(by, line.value)
  if (value !== undefined) emit('inspect', by, value, line.name)
}

/** An entry pressed: a task's link opens its panel, or its card elsewhere (`follow`). */
function press(by: ChangedBy, line: SaidLine, event: MouseEvent) {
  const link = actions.taskLink(by, line.value)
  if (link) actions.follow(link, event, () => inspect(by, line))
  else inspect(by, line)
}

/** A middle press on a task's link opens its card elsewhere, and is a press on it all the same. */
function pressAside(by: ChangedBy, line: SaidLine, event: MouseEvent) {
  const link = actions.taskLink(by, line.value)
  if (link && event.button === 1) actions.follow(link, event, () => inspect(by, line))
}
</script>

<template>
  <section
    class="overview-changes"
    :aria-label="label"
  >
    <component
      :is="headingAs"
      class="overview-changes-head heading-block"
    >
      <Translation
        v-if="wholeText"
        keypath="analytics.overview.changes.moved"
        scope="global"
      >
        <template #measure>{{ measured }}</template>
        <template #whole>
          <span
            class="overview-changes-whole"
            data-part="whole"
            >{{ wholeText }}</span
          >
        </template>
        <template #period>{{ period }}</template>
      </Translation>
      <template v-else>{{ compared }}</template>
    </component>
    <div
      v-if="!comparison"
      class="overview-changes-unread"
    >
      <DataEmptyState
        :title="t('analytics.overview.changes.unread')"
        inline
      />
      <VButton
        size="compact"
        @click="emit('retry')"
      >
        {{ t('platform.actions.retry') }}
      </VButton>
    </div>
    <div
      v-else
      class="overview-changes-columns"
    >
      <div
        v-for="column in columns"
        :key="column.by"
        class="overview-changes-column"
        :data-changed="column.by"
        :data-busy="column.busy"
      >
        <component
          :is="dimensionAs"
          class="overview-changes-dimension"
        >
          {{ column.heading }}
        </component>
        <WaitPlace
          form="options"
          :waiting="column.busy"
        >
          <p
            v-if="column.state === 'failed'"
            class="overview-changes-quiet"
          >
            {{ t('analytics.overview.cards.failed') }}
          </p>
          <p
            v-else-if="column.state === 'still' || column.state === 'unknown'"
            class="overview-changes-quiet"
          >
            {{ t(`analytics.overview.changes.${column.state}`) }}
          </p>
          <ul
            v-else
            class="overview-changes-list"
          >
            <li
              v-for="line in column.lines"
              :key="line.key"
            >
              <component
                :is="line.tag"
                v-tooltip.clipped="line.name"
                class="overview-changes-line"
                :href="line.href"
                :type="line.type"
                :aria-description="line.action"
                :data-way="line.way"
                @click="(event: MouseEvent) => line.action && press(column.by, line, event)"
                @auxclick="(event: MouseEvent) => pressAside(column.by, line, event)"
              >
                <span
                  v-if="line.runs"
                  v-text-runs="line.runs"
                  class="overview-changes-name one-line"
                />
                <span
                  v-else
                  class="overview-changes-name one-line"
                  >{{ line.name }}</span
                >
                <span class="overview-changes-amount">{{ line.amount }}</span>
              </component>
            </li>
            <li
              v-if="column.rest"
              class="overview-changes-line overview-changes-rest"
              data-part="rest"
            >
              <span class="overview-changes-name">{{ t('analytics.overview.changes.rest') }}</span>
              <span class="overview-changes-amount">{{ column.rest }}</span>
            </li>
          </ul>
        </WaitPlace>
      </div>
    </div>
    <p
      v-if="partial"
      class="overview-changes-quiet"
    >
      {{ t('analytics.overview.changes.partial') }}
    </p>
  </section>
</template>

<!-- The heading is a block's, in the type the scale gives that level, as the chart's is. -->
<style scoped src="@/shared/ui/headingLevels.css"></style>

<style scoped>
.overview-changes {
  display: grid;
  gap: var(--space-1);
  align-content: start;
  min-width: 0;
}

.overview-changes-head {
  margin: 0;
}

/* The whole stands in the sentence, before the period: after it, «14 – 18 Dec + 7 d 10 h» read as
   a sum of dates. It goes to the next line whole: squeezed on a phone, its sign stood over its
   hours and minutes. */
.overview-changes-whole {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.overview-changes-unread {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-3);
  align-items: center;
}

/* Three columns side by side where each keeps a project's name beside its amount, the tasks' the
   widest, since a title is a sentence; one under another on a narrow panel. */
.overview-changes-columns {
  display: grid;
  gap: var(--space-3) var(--space-6);

  @container (width >= 40rem) {
    grid-auto-columns: minmax(0, 1fr);
    grid-auto-flow: column;
  }
}

/* A column holds the height of its three values and the rest from the first moment, so the figures
   landing move nothing under them. One under another, that height is held only while they are
   read: kept after, it stood as a gap under every column of one line. */
.overview-changes-column {
  --overview-change-line: calc(1lh + 2 * var(--space-1));

  display: grid;
  align-content: start;
  min-width: 0;
  font: var(--font-detail);

  &[data-busy='true'] {
    min-block-size: calc(5 * var(--overview-change-line));
  }

  @container (width >= 40rem) {
    min-block-size: calc(5 * var(--overview-change-line));
  }
}

.overview-changes-dimension {
  padding-block: var(--space-1);
  margin: 0;
  color: var(--color-text-tertiary);
  font: inherit;
}

.overview-changes-list {
  display: grid;
  min-width: 0;
  padding: 0;
  margin: 0;
  list-style: none;
}

/* A line: the name, cut at the column's edge, and the amount at its end in tabular figures, so the
   amounts of a column are read down one edge. A control takes the inset of a ranked task, so the
   name starts level with the heading. */
.overview-changes-line {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--space-3);
  inline-size: calc(100% + 2 * var(--space-fill-inset));
  min-block-size: var(--overview-change-line);
  padding: var(--space-1) var(--space-fill-inset);
  margin-inline: calc(-1 * var(--space-fill-inset));
  border: 0;
  color: var(--color-text);
  font: inherit;
  text-align: start;
  text-decoration: none;
  background: none;
  border-radius: var(--radius-control);

  &:is([href], [type='button']) {
    cursor: pointer;

    & .overview-changes-name {
      text-decoration: underline;
      text-decoration-color: var(--color-rule-strong);
      text-underline-offset: var(--space-half);
    }

    &:hover {
      background: var(--color-surface-hover);

      & .overview-changes-name {
        text-decoration-color: currentcolor;
      }
    }
  }
}

.overview-changes-name {
  min-width: 0;
}

.overview-changes-amount {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.overview-changes-rest,
.overview-changes-quiet {
  color: var(--color-text-muted);
}

.overview-changes-quiet {
  margin: 0;
  font: var(--font-detail);
}
</style>
