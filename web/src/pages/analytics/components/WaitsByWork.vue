<script setup lang="ts">
/**
 * The waits by the task they stood in and the session that waited: how long the agent stood until
 * a person answered it, until a person wrote after its turn, the two together, and on anything
 * else, with a link to the longest wait for a person on the Timeline, which says how long it was
 * and, under it, what it was for and from when to when it stood. A row that waited for no person
 * has no such wait: the other groupings name the longest of the rest.
 *
 * The rows stand by how long the work waited for a person in all, as the heading over them says,
 * and any column's heading sorts by it (`SectionTable`). In the server's order, waits on a
 * question before any other, two of the longest waits stood behind the fold.
 *
 * Where the columns do not fit, as on a phone, each row stands as a block (`stack`): its name, the
 * times it has with their column's words before each, and the longest on a line of its own.
 *
 * Over the rows one sentence says how long all of them waited for a person, and how much of it was
 * on questions and after turns: the question the section is opened with, which the rows alone left
 * the reader to add up. The sessions wait side by side, so the sentence says it is their sum.
 *
 * A row is named by its task, a link to the task's card, and under it the session, a link to its
 * conversation as anywhere (`SessionLink`). A week of work
 * holds hundreds of rows, most of which waited for no person, so the table opens on the first
 * `FIRST` of its order and one line under it opens the rest.
 */
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import SpendingTableLink from '@/pages/analytics/components/SpendingTableLink.vue'
import { useLineActions } from '@/pages/analytics/composables/useLineActions.ts'
import { useSpendingWords } from '@/pages/analytics/composables/useSpendingWords.ts'

import SectionTable from '@/widgets/section-table/components/SectionTable.vue'
import { useColumnSort } from '@/widgets/section-table/composables/useColumnSort.ts'

import type { WaitExample, WaitReport } from '@/shared/api/analyticsWaitsApi.ts'
import { useFirstRows } from '@/shared/lib/useFirstRows.ts'
import ScreenLink from '@/shared/ui/ScreenLink.vue'
import SessionLink from '@/shared/ui/SessionLink.vue'
import { vTextRuns } from '@/shared/ui/textRuns.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const props = defineProps<{
  emptyWords: { empty: string }
  groups: WaitReport['groups']
  label: string
  /** From when to when an example stood, a line each, and where it opens on the Timeline. */
  example: (one: WaitExample) => { href: string; stood: readonly string[] }
  /** A span of time in the format the section is read in. */
  span: (seconds: number) => string
}>()

const { locale, n, t } = useI18n()
const actions = useLineActions()
const words = useSpendingWords(() =>
  props.groups.flatMap(({ subject }) => (subject ? [{ group: subject }] : [])),
)

/** How many rows stand before the rest are asked for. */
const FIRST = 20

const COLUMNS = ['work', 'you', 'answer', 'message', 'other', 'longest'] as const
type Column = (typeof COLUMNS)[number]
const headingOf = (key: Column) => t(`analytics.waits.byWork.${key}`)
const columns = computed(() =>
  COLUMNS.map((key) => ({
    key,
    text: headingOf(key),
    numeric: key !== 'work',
  })),
)
const sortWords = (column: string) => t('analytics.panel.table.sortBy', { column })

/**
 * A span, or a dash where the work never waited so. Under a second is no wait: what two waits
 * leave of a third by subtraction read «0,000000000000057 s» and set its column's width.
 */
const spanOf = (seconds: number) => (seconds >= 1 ? props.span(seconds) : '—')
const figureOf = (key: Column, seconds: number) => ({
  key,
  label: headingOf(key),
  none: seconds < 1,
  text: spanOf(seconds),
})

/** What a wait was for, by the columns' words. */
const kindOf = (state: string | null) => (state ? [t(`analytics.waits.byWork.kinds.${state}`)] : [])

type Group = WaitReport['groups'][number]

/** The server names the subject and the person's part of every group of this grouping. */
const NO_PERSON = { answer: 0, message: 0 }

function rowOf(group: Group) {
  const task = group.subject?.work_item ?? null
  const session = group.subject?.executor
  const { answer, message } = group.person ?? NO_PERSON
  const other = (group.held ?? 0) - answer - message
  const longest = answer || message ? group.longest[0] : undefined
  const link = actions.taskLink('work_item', task)
  const { href = '', stood = [] } = longest ? props.example(longest) : {}
  return {
    key: group.group,
    name: task ? words.valueLabel('work_item', task) : group.group,
    runs: task ? words.valueRuns('work_item', task) : undefined,
    link,
    tag: link ? 'a' : 'span',
    session: session ? { id: session.id, words: words.valueLabel('executor', session) } : null,
    seconds: { you: answer + message, answer, message, other, longest: longest?.held ?? null },
    figures: [
      figureOf('you', answer + message),
      figureOf('answer', answer),
      figureOf('message', message),
      figureOf('other', other),
    ],
    longest: longest
      ? { href, span: spanOf(longest.held), reason: [...kindOf(longest.state), ...stood] }
      : null,
  }
}
type Row = ReturnType<typeof rowOf>

/** What every row waited for a person, in all; empty where none of them did. */
const total = computed(() => {
  const sum = (part: 'answer' | 'message') =>
    props.groups.reduce((all, { person }) => all + (person?.[part] ?? 0), 0)
  const [answer, message] = [sum('answer'), sum('message')]
  if (answer + message < 1) return ''
  const said = {
    you: props.span(answer + message),
    answer: spanOf(answer),
    message: spanOf(message),
  }
  const parted = answer >= 1 && message >= 1
  return t(parted ? 'analytics.waits.byWork.totalParted' : 'analytics.waits.byWork.total', said)
})

/** A task's name pressed: its card, opened as a reference to it opens anywhere. */
function press({ link }: Row, event: MouseEvent) {
  if (link) actions.openCard(link, event)
}

const {
  sortBy,
  lines: ordered,
  marks,
} = useColumnSort({
  columns: () => COLUMNS.map((key) => ({ key, ascendingFirst: key === 'work' })),
  first: () => 'you',
  lines: () => props.groups.map((group) => rowOf(group)),
  locale: () => locale.value,
  value: (row: Row, column) =>
    column === 'work' ? row.name : row.seconds[column as Exclude<Column, 'work'>],
})
const root = useTemplateRef<HTMLElement>('root')
const {
  folded,
  showAll,
  shown: rows,
} = useFirstRows(
  () => ordered.value,
  FIRST,
  (at) => root.value?.querySelectorAll<HTMLElement>('[data-part="work-wait"]')[at],
)
const all = computed(() => t('platform.actions.showAll', { count: n(props.groups.length) }))
</script>

<template>
  <div
    ref="root"
    class="waits-by-work"
  >
    <p
      v-if="total"
      class="waits-total"
      data-part="waits-total"
    >
      {{ total }}
    </p>
    <SectionTable
      class="waits-table"
      :columns="columns"
      :empty="!groups.length"
      :empty-words="emptyWords"
      :holds="[rows]"
      :label="label"
      :marks="marks"
      :sort-words="sortWords"
      flow
      stack
      @sort="sortBy"
    >
      <template #rows>
        <tr
          v-for="row in rows"
          :key="row.key"
          tabindex="-1"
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
              v-if="row.session"
              class="chart-detail waits-session one-line"
              ><SessionLink
                :session="row.session.id"
                :fallback="row.session.words"
            /></span>
          </th>
          <td
            v-for="figure in row.figures"
            :key="figure.key"
            class="chart-cell"
            data-numeric="true"
            :data-column="figure.key"
            :data-label="figure.label"
            :data-none="figure.none"
          >
            {{ figure.text }}
          </td>
          <td
            class="chart-cell waits-longest"
            data-numeric="true"
            :data-label="headingOf('longest')"
            :data-none="!row.longest"
          >
            <template v-if="row.longest">
              <ScreenLink :href="row.longest.href">{{ row.longest.span }}</ScreenLink>
              <span class="waits-reason">
                <span
                  v-for="line in row.longest.reason"
                  :key="line"
                  class="chart-detail"
                  >{{ line }}</span
                >
              </span>
            </template>
            <span v-else>—</span>
          </td>
        </tr>
      </template>
    </SectionTable>
    <SpendingTableLink
      v-if="folded"
      @press="showAll"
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
}

.waits-total {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

/* The conversation is the quieter of the row's two links, under the task's. */
.waits-session {
  --session-ink: var(--color-text-muted);
}

/* A task's title is a sentence: its column takes what the figures leave and no less than this. */
.waits-work {
  inline-size: 40%;
  min-inline-size: 12rem;
  max-inline-size: 0;
}

/* A row as a block: the name over the times, each behind its column's words, and none that says
   there was no such wait. */
.waits-table[data-fit='stack'] {
  & .waits-work {
    flex-basis: 100%;
    max-inline-size: none;
  }

  & [data-label] {
    display: flex;
    flex-wrap: wrap;
    gap: 0 var(--space-1);
    align-items: baseline;

    &::before {
      content: attr(data-label) / '';
      color: var(--color-text-muted);
      font: var(--font-detail);
    }
  }

  & [data-none='true'] {
    display: none;
  }

  & [data-part='work-wait'] {
    column-gap: var(--space-4);
  }

  & :is(.waits-longest, .waits-reason) {
    flex-basis: 100%;
  }

  & .waits-reason {
    display: flex;
    flex-wrap: wrap;
    gap: 0 var(--space-1);
  }
}
</style>
