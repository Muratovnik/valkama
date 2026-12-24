<script setup lang="ts">
/**
 * The waits by the task they stood in and the session that waited: how long the agent stood until
 * a person answered it, until a person wrote after its turn, and on anything else, with a link to
 * the longest wait for a person on the Timeline that says what it was for. The server puts the
 * tasks that waited for a person first, so the first rows name the work a person held up. A row
 * that waited for no person has no such wait: the other groupings name the longest of the rest.
 *
 * A row is named by its task, a link to the task's card, and under it the session. A week of work
 * holds hundreds of rows, most of which waited for no person, so the table opens on the first
 * `FIRST` and one line under it opens the rest.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import SpendingTableLink from '@/pages/analytics/components/SpendingTableLink.vue'
import { useLineActions } from '@/pages/analytics/composables/useLineActions.ts'
import { useSpendingWords } from '@/pages/analytics/composables/useSpendingWords.ts'

import type { WaitExample, WaitReport } from '@/shared/api/analyticsWaitsApi.ts'
import ChartTable from '@/shared/ui/ChartTable.vue'
import ScreenLink from '@/shared/ui/ScreenLink.vue'
import { vTextRuns } from '@/shared/ui/textRuns.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const props = defineProps<{
  emptyWords: { empty: string }
  groups: WaitReport['groups']
  label: string
  /** An example's words, its time and its moment, and where it opens on the Timeline. */
  example: (one: WaitExample) => { href: string; label: string }
  /** A span of time in the format the section is read in. */
  span: (seconds: number) => string
  /** What a state of the timeline is called. */
  stateName: (state: string) => string
}>()

const { n, t } = useI18n()
const actions = useLineActions()
const words = useSpendingWords(() =>
  props.groups.flatMap(({ subject }) => (subject ? [{ group: subject }] : [])),
)

/** How many rows stand before the rest are asked for: those that waited for a person, mostly. */
const FIRST = 20
const whole = ref(false)

const heads = computed(() => [
  { key: 'work', name: t('analytics.waits.byWork.work'), numeric: false },
  { key: 'answer', name: t('analytics.waits.byWork.answer'), numeric: true },
  { key: 'message', name: t('analytics.waits.byWork.message'), numeric: true },
  { key: 'other', name: t('analytics.waits.byWork.other'), numeric: true },
  { key: 'count', name: t('analytics.waits.count'), numeric: true },
  { key: 'longest', name: t('analytics.waits.byWork.longest'), numeric: true },
])

/**
 * A span, or a dash where the work never waited so. Under a second is no wait: what two waits
 * leave of a third by subtraction read «0,000000000000057 s» and set its column's width.
 */
const spanOf = (seconds: number) => (seconds >= 1 ? props.span(seconds) : '—')

type Group = WaitReport['groups'][number]

/** The server names the subject and the person's part of every group of this grouping. */
const NO_PERSON = { answer: 0, message: 0 }

function rowOf(group: Group) {
  const task = group.subject?.work_item ?? null
  const session = group.subject?.executor
  const { answer, message } = group.person ?? NO_PERSON
  const longest = answer || message ? group.longest[0] : undefined
  const link = actions.taskLink('work_item', task)
  return {
    key: group.group,
    name: task ? words.valueLabel('work_item', task) : group.group,
    runs: task ? words.valueRuns('work_item', task) : undefined,
    link,
    tag: link ? 'a' : 'span',
    session: session ? words.valueLabel('executor', session) : '',
    figures: [
      { key: 'answer', text: spanOf(answer) },
      { key: 'message', text: spanOf(message) },
      { key: 'other', text: spanOf((group.held ?? 0) - answer - message) },
      { key: 'count', text: n(group.count) },
    ],
    longest: longest
      ? { ...props.example(longest), state: longest.state ? props.stateName(longest.state) : '' }
      : null,
  }
}
type Row = ReturnType<typeof rowOf>

/** A task's name pressed: its card, opened as a reference to it opens anywhere. */
function press({ link }: Row, event: MouseEvent) {
  if (link) actions.openCard(link, event)
}

const rows = computed(() =>
  (whole.value ? props.groups : props.groups.slice(0, FIRST)).map((group) => rowOf(group)),
)
const folded = computed(() => props.groups.length > rows.value.length)
const all = computed(() => t('analytics.waits.byWork.all', { count: n(props.groups.length) }))
</script>

<template>
  <div class="waits-by-work">
    <ChartTable
      :empty="!groups.length"
      :label="label"
      :words="emptyWords"
    >
      <thead>
        <tr>
          <th
            v-for="head in heads"
            :key="head.key"
            scope="col"
            class="chart-cell chart-heading"
            :data-numeric="head.numeric"
            :data-column="head.key"
          >
            {{ head.name }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in rows"
          :key="row.key"
          data-part="work-wait"
        >
          <th
            scope="row"
            class="chart-cell chart-name waits-work"
          >
            <span
              v-tooltip.clipped="row.name"
              class="chart-name-line"
            >
              <component
                :is="row.tag"
                :class="{ 'chart-press': row.link }"
                :href="row.link?.href"
                @click="(event: MouseEvent) => press(row, event)"
              >
                <span
                  v-if="row.runs"
                  v-text-runs="row.runs"
                  class="two-lines"
                />
                <span
                  v-else
                  class="two-lines"
                  >{{ row.name }}</span
                >
              </component>
            </span>
            <span
              v-tooltip.clipped="row.session"
              class="chart-detail one-line"
              >{{ row.session }}</span
            >
          </th>
          <td
            v-for="figure in row.figures"
            :key="figure.key"
            class="chart-cell"
            data-numeric="true"
            :data-column="figure.key"
          >
            {{ figure.text }}
          </td>
          <td
            class="chart-cell waits-longest"
            data-numeric="true"
          >
            <template v-if="row.longest">
              <ScreenLink :href="row.longest.href">{{ row.longest.label }}</ScreenLink>
              <span class="chart-detail">{{ row.longest.state }}</span>
            </template>
            <span v-else>—</span>
          </td>
        </tr>
      </tbody>
    </ChartTable>
    <SpendingTableLink
      v-if="folded"
      @press="whole = true"
      >{{ all }}</SpendingTableLink
    >
  </div>
</template>

<style scoped src="@/shared/ui/chartTable.css"></style>

<style scoped>
.waits-by-work {
  display: grid;
  gap: var(--space-1);
  min-inline-size: 0;
  container: waits-by-work / inline-size;
}

/* A task's title is a sentence: its column takes what the figures leave and no less than this. */
.waits-work {
  inline-size: 40%;
  min-inline-size: 12rem;
  max-inline-size: 0;
}

/* The link keeps its line, and what the wait was wraps under it. */
.waits-longest .chart-detail {
  white-space: normal;
}

/* Beside the report's rail on a laptop's window the last column, the one that leads to the wait,
   ran out of the frame. A heading of two words takes two lines there, and how many waits there
   were gives its column up: the other groupings say it. */
@container waits-by-work (inline-size < 56rem) {
  .chart-heading {
    vertical-align: bottom;

    &[data-numeric='true'] {
      white-space: normal;
    }
  }

  .chart-cell[data-column='count'] {
    display: none;
  }
}
</style>
