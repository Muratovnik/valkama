<script setup lang="ts">
/**
 * The done work estimates are judged by: how many done tasks of the scope there are, and the
 * table of them by project and kind, the most tasks first, with how many tasks a row holds and the
 * median of their agent time and of their tokens processed anew. A row of several projects or of
 * none names the space it stands in. Until the scope has as many done tasks as an estimate needs
 * (`min_basis`), the line over the table says so, and a row with fewer says it in place of its
 * figures: no estimate is judged by it, and the median of one task is that task.
 *
 * A row opens to the same figures of its tasks carrying one label. Labels with too few tasks are
 * counted under the others rather than listed. Drawn whole, the table of a store of three thousand
 * tasks was twelve hundred rows, half of them of one task, and what stands under it was out of reach;
 * so it begins with the largest rows (`FIRST`) and shows the rest on request.
 *
 * Each row carries `data-level`, `project_kind` or `project_kind_label`.
 */
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useVolumesWords } from '@/pages/volumes/composables/useVolumesWords.ts'

import { useTableFit } from '@/widgets/section-table/composables/useTableFit.ts'

import type { Volumes } from '@/shared/api/volumesReadApi.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import ChartTable from '@/shared/ui/ChartTable.vue'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{ estimates: Volumes['estimates'] }>()

/** How many rows by project and kind it begins with. */
const FIRST = 10

const { n, t } = useI18n()
const words = useVolumesWords()

type Row = Volumes['estimates']['rows'][number]
/** A row of the table: a group or one of its labels with its figures, or a note across them. */
interface Drawn {
  key: string
  level?: Row['level']
  /** Null where the tasks are too few to judge by. */
  medians?: string[] | null
  name?: string
  note?: string
  open?: boolean
  opens?: boolean
  spoken?: string
  tasks?: string
}

const basis = computed(() => {
  const { basis: count, min_basis: least } = props.estimates
  const line = t('volumes.estimates.basis', { count: n(count) }, count)
  return count < least ? `${line} ${t('volumes.estimates.few', { least: n(least) }, least)}` : line
})

const judges = (row: Row) => row.tasks >= props.estimates.min_basis
const line = (row: Row) => ({
  level: row.level,
  tasks: n(row.tasks),
  medians: judges(row)
    ? [words.span(row.agent_seconds.median), words.compact(row.tokens_anew.median)]
    : null,
})

/** A row's identity across reads, so a refresh leaves open what the reader opened. */
const keyOf = ({ kind, project, space }: Row) =>
  [project.id ?? (project.combinations ? '*' : '-'), space?.key ?? '', kind].join(' ')

/** Each project and kind with the labels under it, which the read lists right after it. */
const groups = computed(() => {
  const found: { key: string; labels: Row[]; row: Row }[] = []
  for (const row of props.estimates.rows)
    if (row.level === 'project_kind') found.push({ key: keyOf(row), labels: [], row })
    else found.at(-1)?.labels.push(row)
  return found
})

const whole = ref(false)
const shown = computed(() => (whole.value ? groups.value : groups.value.slice(0, FIRST)))
const all = computed(() => t('volumes.estimates.all', { count: n(groups.value.length) }))

const opened = ref<ReadonlySet<string>>(new Set())
const markOf = ({ open }: Drawn) => (open ? 'disclosure-open' : 'disclosure-closed')
function toggle(key: string) {
  const next = new Set(opened.value)
  if (!next.delete(key)) next.add(key)
  opened.value = next
}

function labelRows(key: string, group: string, labels: readonly Row[]): Drawn[] {
  const listed = labels.filter((row) => judges(row))
  const fewer = labels.length - listed.length
  const rows = listed.map((row) => ({
    ...line(row),
    key: `${key} ${row.label}`,
    name: t('volumes.estimates.subgroup', { label: row.label }),
    spoken: t('volumes.estimates.subgroupOf', { group, label: row.label }),
  }))
  const least = n(props.estimates.min_basis)
  const rest = {
    key: `${key} fewer`,
    note: t('volumes.estimates.fewer', { count: n(fewer), least }, fewer),
  }
  return fewer ? [...rows, rest] : rows
}

/** The table's rows as drawn: each group, and under an open one its labels. */
const rows = computed<Drawn[]>(() =>
  shown.value.flatMap(({ key, labels, row }) => {
    const name = words.groupName(row)
    const open = opened.value.has(key)
    const opens = labels.some((one) => judges(one))
    const head = { ...line(row), key, name, opens, open }
    return open ? [head, ...labelRows(key, name, labels)] : [head]
  }),
)

const root = useTemplateRef<HTMLElement>('root')
/** Its headings and names at their longest words where the frame is narrow, as a phone's is. */
const fit = useTableFit(root, [() => rows.value], () => ({
  steps: ['one', 'least'],
  otherwise: 'least',
}))
/** Shows every row and puts the reader on the first one that came, the press being gone. */
async function showAll() {
  whole.value = true
  await nextTick()
  const row = root.value?.querySelectorAll<HTMLElement>('[data-level="project_kind"]')[FIRST]
  if (row) placeFocus(row)
}

const little = computed(() => t('volumes.estimates.little'))
const emptyWords = computed(() => ({ empty: t('volumes.estimates.empty') }))
</script>

<template>
  <section
    ref="root"
    class="volumes-estimates volumes-figures"
    :aria-label="t('volumes.estimates.label')"
    :data-fit="fit"
  >
    <h2 class="volumes-heading">
      {{ t('volumes.estimates.label') }}
      <span class="volumes-heading-count">{{ basis }}</span>
    </h2>
    <p class="volumes-subheading">{{ t('volumes.estimates.historical') }}</p>
    <ChartTable
      :empty="!groups.length"
      :label="t('volumes.estimates.label')"
      :words="emptyWords"
    >
      <thead>
        <tr>
          <th
            scope="col"
            class="chart-cell chart-heading"
          >
            {{ t('volumes.estimates.group') }}
          </th>
          <th
            v-for="column in ['tasks', 'time', 'tokens']"
            :key="column"
            scope="col"
            class="chart-cell chart-heading"
            data-numeric="true"
          >
            {{ t(`volumes.estimates.${column}`) }}
          </th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in rows"
          :key="row.key"
          tabindex="-1"
          :data-level="row.level"
        >
          <td
            v-if="row.note"
            class="chart-cell volumes-estimates-note"
            colspan="4"
          >
            {{ row.note }}
          </td>
          <template v-else>
            <th
              scope="row"
              class="chart-cell chart-name"
              :aria-label="row.spoken"
            >
              <VButton
                v-if="row.opens"
                class="volumes-estimates-toggle"
                variant="text"
                size="inline"
                :aria-expanded="row.open"
                flush
                @click="toggle(row.key)"
              >
                <VIcon
                  class="volumes-estimates-mark"
                  :name="markOf(row)"
                  :size="16"
                />
                <span>{{ row.name }}</span>
              </VButton>
              <template v-else>{{ row.name }}</template>
            </th>
            <td
              class="chart-cell volumes-figure"
              data-numeric="true"
            >
              {{ row.tasks }}
            </td>
            <template v-if="row.medians">
              <td
                v-for="(median, at) in row.medians"
                :key="at"
                class="chart-cell volumes-figure"
                data-numeric="true"
              >
                {{ median }}
              </td>
            </template>
            <td
              v-else
              class="chart-cell volumes-estimates-little"
              colspan="2"
            >
              {{ little }}
            </td>
          </template>
        </tr>
      </tbody>
    </ChartTable>
    <VButton
      v-if="shown.length < groups.length"
      class="volumes-estimates-all"
      variant="text"
      size="inline"
      @click="showAll"
    >
      {{ all }}
    </VButton>
  </section>
</template>

<style scoped src="@/shared/ui/chartTable.css"></style>

<style scoped src="@/pages/volumes/components/volumesSection.css"></style>

<style scoped>
.volumes-estimates {
  /* Where a name starts after the arrow of a row that opens: the arrow and the gap after it. */
  --space-estimate-lead: calc(16px + var(--space-1));

  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  min-width: 0;
}

[data-level='project_kind'] > .chart-name {
  font-weight: 600;

  /* A row with nothing to open starts its name where the others start theirs. */
  &:not(:has(> .volumes-estimates-toggle)) {
    padding-inline-start: calc(var(--space-3) + var(--space-estimate-lead));
  }
}

/* The press stands in the row without making it taller, its words on the line of the figures. */
.volumes-estimates-toggle {
  display: inline-grid;
  grid-template-columns: auto auto;
  gap: var(--space-1);
  place-content: center start;
  align-items: baseline;
  min-inline-size: min-content;
  margin-block: calc(-1 * var(--space-2));
  font: inherit;
  text-align: start;
  white-space: normal;
}

/* The arrow stands in the middle of the name's first line. */
.volumes-estimates-mark {
  align-self: start;
  block-size: 1lh;
}

/* A label's row is a subset of the project and kind over it. */
[data-level='project_kind_label'] > .chart-name,
.volumes-estimates-note {
  padding-inline-start: calc(var(--space-6) + var(--space-estimate-lead));
  color: var(--color-text-muted);
}

.volumes-estimates-note,
.volumes-estimates-little {
  color: var(--color-text-tertiary);
}

.volumes-estimates-little {
  text-align: end;
}

.volumes-estimates-all {
  justify-self: start;
}
</style>
