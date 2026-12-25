<script setup lang="ts">
/**
 * The goals of the scope as a tree in the section table (`SectionTable`): each goal, its stages
 * under it to any depth, on the tree's rows (`useGoalTree`, `TreeRowLead`, `useListKeys`). One
 * Tab stop, ↑ ↓ through the rows, → opens a folded row, ← folds an open one or goes to its parent,
 * and Enter or a press anywhere on a row opens its card.
 *
 * The tree lists the goals still open, those closed in the period or both, chosen in the heading
 * (`useGoalsShown`), and stands by when work under each last moved, the newest first: sorted the
 * other way it opens on the goal nobody has touched for longest. It begins with the first thirty
 * rows of that order, ended at a whole goal, and the rest are a press away after them.
 *
 * A row says where the goal stands, when anything under it last moved, with the item that did in
 * the hint, «closed N of M» with how many tasks stood under it at
 * acceptance where that differs, what it spent as time, tokens and cost at API prices, and the
 * estimate of what is left with the done tasks it is judged by. The spend leaves cancelled work
 * out; its hint gives the total with it where the two differ, which is what the goal's card and
 * Analytics show. Every figure is the read's own: a goal's spending is its own work, its stages'
 * rows and its tasks', added up by the server. What the figures cover is said behind the «i»
 * beside the heading, once for the table.
 * Each heading sorts the rows that share a parent by its column; the read's order stands first.
 * A row's name is its reference over its title, and under the title what the row says of itself:
 * the goal over a row past the fifth indent, another space, a part. Each carries `data-part`:
 * `reference`, `title` and `detail`.
 *
 * A space with no goal says so in the table's place, the work outside goals being counted below.
 * Each row carries `data-id` and `data-reference`, and each figure `data-figure`: `moved`,
 * `closed`, `spent` or `remaining`.
 */
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useGoalsShown } from '@/pages/volumes/composables/useGoalsShown.ts'
import { goalLines, useGoalTree } from '@/pages/volumes/composables/useGoalTree.ts'
import type { GoalLine } from '@/pages/volumes/composables/useGoalTree.ts'
import { useVolumesWords } from '@/pages/volumes/composables/useVolumesWords.ts'

import SectionTable from '@/widgets/section-table/components/SectionTable.vue'
import { useColumnSort } from '@/widgets/section-table/composables/useColumnSort.ts'

import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'
import { PARTS, UNKNOWN } from '@/entities/work-item/composables/useGoalSpendWords.ts'
import type { Figure } from '@/entities/work-item/composables/useGoalSpendWords.ts'

import type { Volumes, VolumesGoal } from '@/shared/api/volumesReadApi.ts'
import { useReferenceLinks } from '@/shared/lib/referenceLinks.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { scrollBox } from '@/shared/lib/scrollBox.ts'
import { standingOf } from '@/shared/lib/standing.ts'
import { treeRowAttrs } from '@/shared/lib/treeRows.ts'
import { useFirstRows } from '@/shared/lib/useFirstRows.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'
import { useStandingName } from '@/shared/lib/useStateName.ts'
import { vHoldPlace } from '@/shared/ui/holdPlace.ts'
import InfoTip from '@/shared/ui/InfoTip.vue'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'
import SemanticState from '@/shared/ui/SemanticState.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import TreeRowLead from '@/shared/ui/TreeRowLead.vue'
import { useListKeys } from '@/shared/ui/useListKeys.ts'

const props = defineProps<{
  goals: Volumes['goals']
  measuredFrom: string | null
  /** The moment the ages are counted to. */
  now: Date
  /** The space the reader's folds are kept by; every space has a key of its own. */
  space: string
}>()

const { locale, t } = useI18n()
const moment = useMoment()
const words = useVolumesWords()
const standingName = useStandingName()
const resolve = useReferenceLinks()

/** How many rows stand before the rest are asked for: some three screens of goals. */
const FIRST = 30

/** The deepest level the indent reaches; a row deeper names the row over it. */
const LEVELS = 5

const COLUMNS = ['goal', 'state', 'moved', 'closed', 'spent', 'remaining'] as const
type Column = (typeof COLUMNS)[number]
const NUMERIC: ReadonlySet<Column> = new Set(['moved', 'closed', 'spent', 'remaining'])

const { include, list, options: lists, shown } = useGoalsShown(() => props.goals)
const lines = computed(() => goalLines(shown.value))
const readOrder = computed(() => new Map(lines.value.map((line, at) => [line, at])))

const {
  sortBy,
  lines: sorted,
  marks,
} = useColumnSort({
  columns: () => COLUMNS.map((key) => ({ key, ascendingFirst: key === 'goal' || key === 'state' })),
  first: () => 'moved',
  lines: () => lines.value,
  locale: () => locale.value,
  value: (line: GoalLine, column) => {
    const { goal } = line
    if (column === 'goal') return readOrder.value.get(line) ?? 0
    if (column === 'state') return standingName(goal)
    if (column === 'moved') return goal.last_activity && Date.parse(goal.last_activity.at)
    if (column === 'closed') return goal.tasks.total ? goal.tasks.closed / goal.tasks.total : 0
    if (column === 'spent') return goal.spent.agent_seconds
    return goal.remaining?.estimated ? goal.remaining.agent_seconds : null
  },
})

const tree = useGoalTree({ sorted: () => sorted.value, space: () => props.space })
/** A figure's cell: its text, the hint that says why it is «—» or not whole, and its hook. */
interface FigureCell extends Figure {
  /** What stands under the figure: the estimate's done tasks, the count at acceptance. */
  basis: string
  /** The hint as the cell's description; absent with no hint, so nothing empty is read out. */
  description: string | undefined
  key: 'closed' | 'moved' | 'remaining' | 'spent'
  /**
   * Its time, its tokens and its cost, which stand on lines of their own where the table is short of room; a part
   * with no digit, such as «nothing spent», is words, which may break between them.
   */
  parts: { text: string; words: boolean }[]
}

const DIGIT = /\d/u

const cell = (key: FigureCell['key'], figure: Figure, basis = ''): FigureCell => ({
  ...figure,
  key,
  basis,
  description: figure.hint || undefined,
  parts: figure.text.split(PARTS).map((text) => ({ text, words: !DIGIT.test(text) })),
})

/** What the row says under its name: the row over a row past the indent, its space, its part. */
function detailOf(goal: VolumesGoal, depth: number): string {
  const under =
    depth >= LEVELS && goal.parent_reference
      ? t('volumes.goals.under', { reference: goal.parent_reference })
      : ''
  const space = goal.other_space
    ? t('volumes.goals.otherSpace', { space: goal.other_space.key })
    : ''
  return [under, space, goal.partial ? t('volumes.goals.partial') : ''].filter(Boolean).join(' · ')
}

/** How long ago anything under the goal moved, with the item that did and when in its hint. */
function movedOf({ last_activity: last }: VolumesGoal): Figure {
  return last
    ? { text: words.age(last.at, props.now), hint: `${last.reference} · ${moment(last.at)}` }
    : { text: UNKNOWN, hint: '' }
}

const root = ref<HTMLElement | null>(null)
function rowAt(index: number) {
  return root.value?.querySelector<HTMLElement>(`tbody tr:nth-child(${index + 1})`)
}

/** Where the first rows end: at a goal of the top level, never between a goal and its stages. */
function firstCut(): number {
  const all = tree.rows.value
  const next = all.findIndex((row, at) => at >= FIRST && row.depth === 0)
  return next < 0 ? all.length : next
}
const {
  folded,
  showAll,
  shown: drawn,
  unfold,
} = useFirstRows(() => tree.rows.value, firstCut, rowAt)
/** The goals of the list, as its choice counts them: a stage is a row of its goal. */
const more = computed(() => (folded.value ? shown.value.length : undefined))
/** Where a row stands among those drawn; one past the first rows stands nowhere. */
function placeOf(id: string) {
  const at = tree.placeOf(id)
  return at < drawn.value.length ? at : -1
}

const rows = computed(() =>
  drawn.value.map((row) => {
    const { goal } = row.item
    const { basis, ...remaining } = words.remaining(goal)
    return {
      row,
      goal,
      detail: detailOf(goal, row.depth),
      labelledBy: `${nameOf(row.id, 'reference')} ${nameOf(row.id, 'title')}`,
      figures: [
        cell('moved', movedOf(goal)),
        cell('closed', { text: words.closed(goal), hint: '' }, words.accepted(goal)),
        cell('spent', words.spendOf(goal, props.measuredFrom)),
        cell('remaining', remaining, basis),
      ],
    }
  }),
)

const HEADINGS: Record<Column, string> = {
  goal: 'volumes.goals.goal',
  state: 'volumes.goals.state',
  moved: 'volumes.goals.moved',
  closed: 'volumes.goals.closed',
  spent: 'volumes.goals.spent',
  remaining: 'volumes.goals.remaining',
}
const columns = computed(() =>
  COLUMNS.map((key) => ({ key, text: t(HEADINGS[key]), numeric: NUMERIC.has(key) })),
)
const sortWords = (column: string) => t('volumes.goals.sortBy', { column })
const emptyWords = computed(() => ({
  empty: t('volumes.goals.noGoals'),
  emptyDescription: t('volumes.goals.noGoalsDescription'),
}))
const holds = computed(() => [shown.value])

const nameOf = (id: string, part: string) => `goal-${id}-${part}`

const open = (reference: string) => resolve({ kind: 'work-item', value: reference })?.open()

/** Centring a tall stage hides its reference behind the sticky sort controls. */
function reveal(index: number) {
  const row = rowAt(index)
  const viewport = scrollBox(row ?? null, true)
  if (!row || !viewport) return false
  const head = Number.parseFloat(getComputedStyle(viewport).scrollPaddingTop) || 0
  if (row.offsetHeight <= viewport.clientHeight - head) return false
  row.scrollIntoView({ block: 'start', inline: 'nearest' })
  return true
}

const keys = useListKeys(
  root,
  () => ({
    count: () => rows.value.length,
    heightAt: (index) => rowAt(index)?.offsetHeight ?? 0,
    idAt: (index) => rows.value[index]?.row.id,
    placeOf,
    reveal,
  }),
  open,
  { kind: 'row', tree },
)
const { tabStop, toggle } = keys

/** Brings a goal's row into view with the focus on it, opening the folded rows it stands under. */
async function show(id: string) {
  include(id)
  const over: string[] = []
  for (let at = tree.parentOf(id); at !== null; at = tree.parentOf(at)) over.unshift(at)
  for (const parent of over) if (tree.expanded(parent) === false) tree.toggle(parent)
  if (placeOf(id) < 0) unfold()
  await nextTick()
  const at = placeOf(id)
  const row = at < 0 ? null : rowAt(at)
  if (!row) return
  if (reveal(at)) placeFocus(row, { preventScroll: true })
  else placeFocus(row)
}
defineExpose({ show })
</script>

<template>
  <div
    ref="root"
    v-hold-place="list"
    class="volumes-goals"
  >
    <SectionTable
      class="volumes-goals-table"
      :columns="columns"
      :empty="!rows.length"
      :empty-words="emptyWords"
      :holds="holds"
      :label="t('volumes.goals.label')"
      :marks="marks"
      :more="more"
      :sort-words="sortWords"
      stack
      tree
      @more="showAll"
      @sort="sortBy"
    >
      <template #head>
        <div class="volumes-goals-head">
          <h2 class="volumes-heading">{{ t('volumes.goals.label') }}</h2>
          <InfoTip :label="t('volumes.goals.about')">
            <p class="volumes-goals-measures">{{ t('volumes.goals.measures') }}</p>
          </InfoTip>
          <SegmentedControl
            v-model="list"
            class="volumes-goals-lists"
            size="compact"
            :label="t('volumes.goals.lists.label')"
            :options="lists"
          />
        </div>
      </template>
      <template #rows>
        <tr
          v-for="line in rows"
          :key="line.row.id"
          class="row-state tabular cells volumes-goal-row"
          v-bind="treeRowAttrs(line.row)"
          :aria-labelledby="line.labelledBy"
          :data-id="line.row.id"
          :data-reference="line.goal.reference"
          :tabindex="tabStop(line.row.id)"
        >
          <th
            scope="row"
            class="chart-cell chart-name volumes-goal"
            tabindex="-1"
          >
            <span class="volumes-goal-line">
              <TreeRowLead
                :depth="line.row.depth"
                :expanded="line.row.expanded"
                :levels="LEVELS"
                :name="line.goal.reference"
                @toggle="toggle(line.row.id)"
              />
              <span class="volumes-goal-words">
                <span
                  :id="nameOf(line.row.id, 'reference')"
                  class="volumes-goal-reference"
                  data-part="reference"
                  >{{ line.goal.reference }}</span
                >
                <span
                  :id="nameOf(line.row.id, 'title')"
                  v-tooltip.clipped="line.goal.title"
                  v-work-item-title="line.goal.title"
                  class="volumes-goal-title"
                  data-part="title"
                />
                <span
                  v-if="line.detail"
                  class="chart-detail"
                  data-part="detail"
                  >{{ line.detail }}</span
                >
              </span>
            </span>
          </th>
          <td
            class="chart-cell"
            tabindex="-1"
            :data-label="t(HEADINGS.state)"
          >
            <SemanticState
              dimension="work-item-state"
              :state="standingOf(line.goal)"
              :label="standingName(line.goal)"
            />
          </td>
          <td
            v-for="figure in line.figures"
            :key="figure.key"
            v-tooltip.detail="figure.hint"
            class="chart-cell volumes-figure"
            data-numeric="true"
            tabindex="-1"
            :data-figure="figure.key"
            :data-label="t(HEADINGS[figure.key])"
            :aria-description="figure.description"
          >
            <span
              v-for="(part, at) in figure.parts"
              :key="at"
              class="volumes-figure-part"
              :class="{ 'volumes-figure-words': part.words }"
              ><span
                v-if="at"
                class="volumes-figure-joint"
                >{{ PARTS }}</span
              >{{ part.text }}</span
            >
            <!-- The space keeps the basis a word of its own in the cell's text. -->
            <progress
              v-if="figure.key === 'closed' && line.goal.tasks.total > 0"
              class="volumes-goal-progress"
              aria-hidden="true"
              :max="line.goal.tasks.total"
              :value="line.goal.tasks.closed"
            />
            <span
              v-if="figure.basis"
              class="chart-detail volumes-figure-basis"
              >{{ ` ${figure.basis}` }}</span
            >
          </td>
        </tr>
      </template>
    </SectionTable>
  </div>
</template>

<style scoped src="@/shared/ui/chartTable.css"></style>

<style scoped src="@/shared/ui/rowStates.css"></style>

<style scoped src="@/pages/volumes/components/volumesSection.css"></style>

<style scoped>
.volumes-goals {
  min-width: 0;
}

/* The frame holds the panel's height less the section's heading, which the page's layout gives:
   no guess at what stands over the panel, which a bar of two rows on a phone made wrong. */
.volumes-goals-table {
  --size-section-table-over: calc(100dvh - 100cqb + 3rem);
}

.volumes-goals-head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.volumes-goals-lists {
  margin-inline-start: auto;
}

.volumes-goals-measures {
  margin: 0;
}

/* A row's cells stand on its middle, and an estimate's basis stands under its figure. */
.volumes-goal-row {
  cursor: pointer;

  & > .chart-cell {
    vertical-align: middle;
    padding-block: var(--space-3);
    font: var(--font-detail);
  }
}

.volumes-goal-progress {
  display: block;
  width: 100%;
  min-width: 0;
  max-width: 5rem;
  height: var(--space-1);
  margin-block-start: var(--space-1);
  margin-inline-start: auto;
  background: var(--color-rule-strong);
  overflow: hidden;
  border-radius: 999px;
  appearance: none;

  /* Drawn here, in quiet ink: its length says the share. Once the app's reset gives the element
     a border of its own, the browser leaves its own bar and draws a green of no palette. */
  &::-webkit-progress-bar {
    background: var(--color-rule-strong);
  }

  &::-webkit-progress-value {
    background: var(--color-text-muted);
  }

  &::-moz-progress-bar {
    background: var(--color-text-muted);
  }

  @media (forced-colors: active) {
    background: GrayText;
    forced-color-adjust: none;

    &::-webkit-progress-bar {
      background: GrayText;
    }

    &::-webkit-progress-value {
      background: CanvasText;
    }

    &::-moz-progress-bar {
      background: CanvasText;
    }
  }
}

.volumes-goal {
  color: var(--color-text);
  font: inherit;
  text-align: start;
}

/* The indent and its arrow, then the row's words: its reference over its title, and under the
   title what the row says of itself, such as the goal over a row past the fifth indent, all on
   the title's edge. While the table has room for it, the words keep their own width whatever the
   indent takes, so a deep row's title reads on lines as long as a shallow one's (where it has not,
   they give way, below): beside the reference, in a column held at its
   least, a goal six levels down kept some 54px of 276 for its title, which broke into six lines,
   and its «in MAIN-17» stood at the cell's start, 182px left of the title. The arrow stands on the
   reference's line. */
.volumes-goal-line {
  display: flex;
  align-items: flex-start;
  min-width: 0;
}

.volumes-goal-words {
  display: grid;
  flex: 1;
  min-inline-size: 11rem;
}

.volumes-goal-reference {
  color: var(--color-text-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* Where the table is too narrow for its headings on one line (`SectionTable`), a spend stands on
   lines of its own, time over tokens over cost, and the column of names takes the room that gives:
   on one line the time and the tokens alone took 171px a column and left the names 276. */
.volumes-goals-table:not([data-fit='one']) .volumes-figure-part {
  display: block;

  & + .volumes-figure-part {
    margin-block-start: var(--space-1);
    color: var(--color-text-muted);
    font: var(--font-detail);
    font-variant-numeric: tabular-nums;
  }
}

.volumes-goals-table:not([data-fit='one']) .volumes-figure-joint {
  display: none;
}

/* Where even two lines leave a column past the frame (`least`), the names give way down to 8rem,
   the indent kept: at their longest word a deep title stood in a column of one word a line, and
   past 8rem a goal reads better as a block of its own (`stack`). A figure said in words — «расхода нет», the done tasks an
   estimate is judged by — breaks between its words; a figure with digits keeps its line. At 1280
   in Russian, a goal six levels deep held the names at 320px and «Осталось ≈» stood 135px past
   the frame. */
.volumes-goals-table[data-fit='least'] {
  & .volumes-goal-words {
    min-inline-size: 8rem;
  }

  & :is(.volumes-figure-words, .volumes-figure-basis) {
    overflow-wrap: normal;
    white-space: normal;
  }
}

.volumes-figure-basis {
  margin-block-start: var(--space-1);
}

/* The title, status and labelled measures stay together once the columns cannot fit.
   The same row still owns focus, expansion and the route to the goal. */
.volumes-goals-table[data-fit='stack'] {
  --space-tree-step: calc(var(--space-2) + var(--space-half));

  & .volumes-goal-row {
    gap: var(--space-2) var(--space-4);
    padding-block: var(--space-4);
  }

  & .volumes-goal {
    flex-basis: 100%;
  }

  & .volumes-goal-words {
    min-inline-size: 0;
  }

  & .volumes-goal-row > [data-label] {
    display: grid;
    flex: 1 1 18rem;
    grid-template-columns: minmax(0, 1fr) minmax(0, auto);
    column-gap: var(--space-3);
    align-content: start;
    padding: 0;
    text-align: end;
    white-space: normal;

    &::before {
      content: attr(data-label) / '';
      grid-area: 1 / 1;
      color: var(--color-text-muted);
      font: var(--font-detail);
      text-align: start;
    }

    & > * {
      grid-column: 2;
      justify-self: end;
    }
  }
}
</style>
