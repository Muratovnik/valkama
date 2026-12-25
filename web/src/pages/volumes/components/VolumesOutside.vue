<script setup lang="ts">
/**
 * The scope's tasks under no goal, by project and by label, each row saying how many of its
 * tasks stand in each of the eight categories, in the model's order: an open category as they
 * stand now, Done and Cancelled those that came to a close in the period. By project each task
 * stands in one row, so the rows add up to the count over them; by label in the row of each of
 * its labels, or of none, adding up to no total. The rows come as the read orders them, the most
 * tasks first; the labels begin with the largest (`FIRST`) and the rest are shown on request, as a
 * store's two hundred labels, most of them on a task or two, put what stands under the table seven
 * screens away.
 *
 * Each table is a section's (`ChartTable`); each row carries `data-row`, its project's id or its
 * label (`-` for none, `*` for several projects), and each figure `data-category`.
 * A nonzero figure carries a bar marked `data-bar`. Where the columns do not fit the frame,
 * the headings and the names come down to their longest words
 * (`useTableFit`, `least`); where even that does not fit, each row stands as a block of its own
 * (`stack`), as the commits on no card do: its name on its first line, then its figures above zero
 * in columns alike in every block, each beside its category's name, so nothing scrolls sideways.
 * Scrolling, the categories past the frame were out of sight until the table's end. A block's
 * zeros are not drawn but still read, each with its column's heading (`data-zero`); every one
 * drawn, a block was eight lines of mostly zeros, and the section ran the page six times longer
 * on a phone. A row stands for tasks it counts, so it has a figure above zero; one with none
 * would draw its zeros.
 */
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useVolumesWords } from '@/pages/volumes/composables/useVolumesWords.ts'

import { useTableFit } from '@/widgets/section-table/composables/useTableFit.ts'

import { STATE_CATEGORIES } from '@/shared/api/planningModel.ts'
import type { Volumes } from '@/shared/api/volumesReadApi.ts'
import { useFirstRows } from '@/shared/lib/useFirstRows.ts'
import ChartTable from '@/shared/ui/ChartTable.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{ outside: Volumes['outside']; selectedLabels: readonly string[] }>()

/** How many labels stand before the rest are asked for. */
const FIRST = 20

const { n, t } = useI18n()
const words = useVolumesWords()

type Categories = Volumes['outside']['by_label'][number]['categories']
type StateCategory = (typeof STATE_CATEGORIES)[number]

/** Whether a row counts anything, which lets its block leave its zeros undrawn. */
const counts = (categories: Categories) =>
  STATE_CATEGORIES.some((category) => (categories[category] ?? 0) > 0)

/** A figure of zero in a row that counts something, which its block leaves undrawn. */
function zero(row: { categories: Categories; counts: boolean }, category: StateCategory) {
  return row.counts && !row.categories[category] ? '' : undefined
}

// A task can carry several labels. Compare counts on one scale without adding the rows.
const maximum = computed(() => {
  let most = 0
  for (const row of [...props.outside.by_project, ...props.outside.by_label]) {
    for (const category of STATE_CATEGORIES) most = Math.max(most, row.categories[category] ?? 0)
  }
  return most
})
function bar(value: number) {
  return { inlineSize: `${(value / Math.max(1, maximum.value)) * 100}%` }
}
const root = useTemplateRef<HTMLElement>('root')
const labels = useFirstRows(
  () => props.outside.by_label,
  FIRST,
  (at) => root.value?.querySelectorAll<HTMLElement>('[data-table="label"] [data-row]')[at],
)
const { folded, showAll } = labels
const all = computed(() =>
  t('platform.actions.showAll', { count: n(props.outside.by_label.length) }),
)
const tables = computed(() => [
  {
    key: 'project',
    label: t('volumes.outside.byProject'),
    heading: t('volumes.outside.project'),
    description: t('volumes.outside.projectRows'),
    legend: true,
    folded: false,
    rows: props.outside.by_project.map((row) => ({
      key: row.project.id ?? (row.project.combinations ? '*' : '-'),
      name: words.projectName(row.project),
      categories: row.categories,
      counts: counts(row.categories),
    })),
  },
  {
    key: 'label',
    label: t('volumes.outside.byLabel'),
    heading: t('volumes.outside.tag'),
    description: props.selectedLabels.length
      ? t('volumes.outside.filteredLabelRows', { labels: props.selectedLabels.join(', ') })
      : t('volumes.outside.labelRows'),
    legend: false,
    folded: folded.value,
    rows: labels.shown.value.map((row) => ({
      key: row.label,
      name: row.label ?? t('volumes.outside.noLabel'),
      categories: row.categories,
      counts: counts(row.categories),
    })),
  },
])
// Project groups partition the tasks. Label groups overlap and must never be summed.
const summary = computed(() => {
  const totals = { open: 0, blocked: 0, completed: 0, cancelled: 0 }
  for (const { categories } of props.outside.by_project) {
    for (const key of STATE_CATEGORIES) {
      const count = categories[key] ?? 0
      if (key === 'completed' || key === 'cancelled') totals[key] += count
      else totals.open += count
    }
    totals.blocked += categories.blocked ?? 0
  }
  return totals
})
const emptyWords = computed(() => ({ empty: t('volumes.outside.empty') }))

/** Both tables at their words' width while it fits, at their least next, else a block a row. */
const fit = useTableFit(root, [() => tables.value], () => ({
  steps: ['one', 'least'],
  otherwise: 'stack',
}))
</script>

<template>
  <section
    ref="root"
    class="volumes-outside volumes-figures"
    :aria-label="t('volumes.outside.label')"
    :data-fit="fit"
  >
    <h2 class="volumes-heading">
      {{ t('volumes.outside.label') }}
      <span class="volumes-heading-count">{{
        t('volumes.outside.count', { count: n(outside.tasks) }, outside.tasks)
      }}</span>
    </h2>
    <div
      v-if="outside.by_project.length"
      class="volumes-outside-summary"
    >
      <span
        >{{ t('volumes.outside.open', { count: n(summary.open) })
        }}<template v-if="summary.blocked">{{
          t('volumes.outside.blocked', { count: n(summary.blocked) })
        }}</template></span
      >
      <span>{{
        t('volumes.outside.period', { done: n(summary.completed), cancelled: n(summary.cancelled) })
      }}</span>
    </div>
    <div
      v-for="table in tables"
      :key="table.key"
      class="volumes-outside-part"
      :data-table="table.key"
    >
      <h3 class="volumes-part-heading">{{ table.label }}</h3>
      <p class="volumes-subheading">
        {{ table.description }}
        <span
          v-if="table.legend"
          class="volumes-outside-zero-key"
          >{{ t('volumes.outside.zeroKey') }}</span
        >
      </p>
      <ChartTable
        :empty="!table.rows.length"
        :label="`${t('volumes.outside.label')}: ${table.label}`"
        :words="emptyWords"
        fit-in-section
      >
        <thead class="volumes-stack-head">
          <tr>
            <th
              scope="col"
              class="chart-cell chart-heading"
            >
              {{ table.heading }}
            </th>
            <th
              v-for="category in STATE_CATEGORIES"
              :key="category"
              scope="col"
              class="chart-cell chart-heading"
              data-numeric="true"
            >
              {{ t(`workItem.category.${category}`) }}
            </th>
          </tr>
        </thead>
        <tbody class="volumes-stack-body">
          <tr
            v-for="row in table.rows"
            :key="row.key ?? 0"
            class="volumes-stack-row volumes-outside-row"
            tabindex="-1"
            :data-row="row.key ?? '-'"
          >
            <th
              scope="row"
              class="chart-cell chart-name volumes-outside-name"
            >
              {{ row.name }}
            </th>
            <td
              v-for="category in STATE_CATEGORIES"
              :key="category"
              class="chart-cell volumes-figure volumes-outside-figure"
              data-numeric="true"
              :data-category="category"
              :data-label="t(`workItem.category.${category}`)"
              :data-zero="zero(row, category)"
            >
              <span class="volumes-outside-count">{{ n(row.categories[category] ?? 0) }}</span>
              <span
                v-if="row.categories[category]"
                class="volumes-meter"
                aria-hidden="true"
              >
                <span
                  class="volumes-bar"
                  :style="bar(row.categories[category] ?? 0)"
                  data-bar
                />
              </span>
            </td>
          </tr>
        </tbody>
      </ChartTable>
      <VButton
        v-if="table.folded"
        class="volumes-all"
        variant="text"
        size="inline"
        @click="showAll"
      >
        {{ all }}
      </VButton>
    </div>
  </section>
</template>

<style scoped src="@/shared/ui/chartTable.css"></style>

<style scoped src="@/pages/volumes/components/volumesSection.css"></style>

<style scoped>
.volumes-outside-summary {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-5);
  color: var(--color-text-muted);
  font: var(--font-line);
  font-variant-numeric: tabular-nums;
}

.volumes-outside-figure {
  position: relative;
}

.volumes-meter {
  position: absolute;
  inset-block-end: var(--space-half);
  inset-inline-end: max(var(--space-2), var(--chart-table-padding-reduced));
  display: flex;
  justify-content: end;
  height: var(--space-1);
  inline-size: 3rem;
}

.volumes-bar {
  min-width: var(--space-hair);
  background: var(--color-text-tertiary);
  border-radius: var(--radius-control);
}

.volumes-outside,
.volumes-outside-part {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  min-width: 0;
}

/* A part's name stands by its own line and table, not by the part before. */
.volumes-outside-part {
  gap: var(--space-2);
}

.volumes-outside:not([data-fit='stack']) .volumes-outside-figure[data-zero] {
  &::after {
    content: '·' / '';
    color: var(--color-text-muted);
  }

  & .volumes-outside-count {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    white-space: nowrap;
    overflow: hidden;
    clip-path: inset(50%);
  }
}

.volumes-outside[data-fit='stack'] .volumes-outside-zero-key {
  display: none;
}

/* Where even that does not fit (`stack`, the section's block in `volumesSection.css`), a row is a
   block: its name across it, then its figures in as many columns as the frame holds, each column
   as wide as the longest category's name with five figures beside it («Заблокировано» and 98765
   take 11.7em), so the columns of every block stand at one edge. Columns stand a column gutter
   apart, so a figure is not read as the next category's: 12px apart, 98765 stood nearer «Отложено»
   than its own name. A figure ends its column and its category's name, in a heading's ink, starts
   it; that name is drawn and not read, as the cell's column heading says it aloud. */
.volumes-outside[data-fit='stack'] {
  & .volumes-outside-row {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 12em), 1fr));
    column-gap: var(--size-column-gutter);
  }

  & .volumes-outside-name {
    grid-column: 1 / -1;
  }

  /* A block draws its figures above zero only: a zero is cut to nothing, out of the block's columns,
     and read with its column's heading as every figure is. */
  & .volumes-outside-figure[data-zero] {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    white-space: nowrap;
    overflow: hidden;
    clip-path: inset(50%);
  }

  & .volumes-meter {
    inset-inline-end: 0;
  }

  & .volumes-outside-figure {
    display: flex;
    gap: var(--space-label-value);
    justify-content: space-between;
    align-items: baseline;
    padding-block-end: var(--space-2);

    &::before {
      content: attr(data-label) / '';
      color: var(--color-text-tertiary);
      font: var(--font-name);
    }
  }
}
</style>
