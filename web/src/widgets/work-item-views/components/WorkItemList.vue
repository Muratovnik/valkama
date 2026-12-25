<script setup lang="ts">
/**
 * The same work as rows, in the queue's order unless the view says another, and
 * sortable by the columns that decide what to pick up.
 *
 * A table rather than a wall, because a list answers a different question:
 * across every state at once, what is urgent, what is unheld, what moved last.
 * Kanban answers where the work sits.
 *
 * The title is what a row is read for, so it takes the width the other columns
 * leave; they are as wide as what they hold, and the goal's path, whose values run
 * long, stops at a measure and ends in an ellipsis with the whole path on
 * hover. Where the list is too narrow for every column, columns give way in a
 * stated order rather than being pushed off the edge (`listColumns.ts`). «Project»
 * stands only where the host gives the space's projects: a space of several, with no
 * project chosen, as a tile marks its project.
 *
 * Only the current row and its time control, when shown, take Tab in the list
 * before entry. Enter on the row or a click outside its controls opens the card.
 * Closing the card brings focus back to that row (`useListKeys.ts`).
 *
 * A long list draws only the rows in and about its window, with gap rows for
 * the rest, and keeps the Tab stop and the row focus is in drawn wherever it
 * scrolls (`useWindowRows.ts`); a shorter one draws every row
 * (`useStagedRows.ts`). Since the browser's find would reach only the rows
 * drawn, Ctrl+F opens the list's own (`WorkItemListFind.vue`), which reads the
 * words of every row as `listRowWords.ts` says the template draws them.
 *
 * Every facet a row prints comes from the facet registry, in its words, and in
 * the order every surface reads an item in: the kind leads the reference as a
 * glyph, in a slot of its own so a reference stands where the one above it does;
 * the priority column says the priority, the default quietly, and where that
 * column has folded away the priority's glyph follows the reference instead; the state is
 * followed by the client whose session is on the work, as a tile draws it, and by nothing
 * where nobody is, a task at work with nobody on it saying «Waiting» there and why under its title; an open blocker is the one readiness a row says. The glyphs filter by
 * pointer. Tab reaches the labels once focus enters the row.
 *
 * Grouped by goal, the list is a tree (`useListTree.ts`) and a `treegrid`: the
 * whole scope as rows by depth, each goal and stage folding what is under it,
 * and under a filter what matched with the path to it, the path's rows in a
 * quieter tone with the count of what matched under them. The row itself takes
 * focus there, not its reference (`useListKeys.ts`); the role and the row's
 * level and place come from `treeRows.ts` alone. Which of the two the list is
 * is decided when it is made, so its host makes it again to change it.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { listFindWords } from '@/widgets/work-item-views/components/listFindWords.ts'
import { listGroupCell, listRefCell } from '@/widgets/work-item-views/components/listRefCell.ts'
import { listUnderTitle } from '@/widgets/work-item-views/components/listUnderTitle.ts'
import WorkItemListFind from '@/widgets/work-item-views/components/WorkItemListFind.vue'
import WorkItemListHead from '@/widgets/work-item-views/components/WorkItemListHead.vue'
import WorkItemListTreeWords from '@/widgets/work-item-views/components/WorkItemListTreeWords.vue'
import { useListFit } from '@/widgets/work-item-views/composables/useListFit.ts'
import { useListGoalSpend } from '@/widgets/work-item-views/composables/useListGoalSpend.ts'
import { useListRuns } from '@/widgets/work-item-views/composables/useListRuns.ts'
import { useListTreeRows } from '@/widgets/work-item-views/composables/useListTreeRows.ts'
import type { ListTreeScope } from '@/widgets/work-item-views/composables/useListTreeRows.ts'
import { useListWords } from '@/widgets/work-item-views/composables/useListWords.ts'
import type { SpaceProject } from '@/widgets/work-item-views/utils/boardLanes.ts'
import { drawnColumns, isFolded } from '@/widgets/work-item-views/utils/listColumns.ts'
import type { SortKey } from '@/widgets/work-item-views/utils/listColumns.ts'
import { ROW_FACETS } from '@/widgets/work-item-views/utils/listRowWords.ts'
import { restoreListFocus } from '@/widgets/work-item-views/utils/listVisit.ts'
import type { ListVisit } from '@/widgets/work-item-views/utils/listVisit.ts'
import { orderedWork, QUEUE_ORDER } from '@/widgets/work-item-views/utils/workOrder.ts'
import type { ViewSort } from '@/widgets/work-item-views/utils/workOrder.ts'

import WorkItemTiming from '@/entities/work-item/components/WorkItemTiming.vue'
import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'
import { EMPTY_WORK_FILTER, isWorkFilterEmpty } from '@/entities/work-item/utils/workFilter.ts'
import type { WorkFilter, WorkFilterToken } from '@/entities/work-item/utils/workFilter.ts'

import type { LiveWork } from '@/shared/api/liveWorkModel.ts'
import type { PlanningEdge, WorkItemBrief } from '@/shared/api/planningModel.ts'
import { treeGridAttrs, treeRowAttrs } from '@/shared/lib/treeRows.ts'
import { useStandingName } from '@/shared/lib/useStateName.ts'
import DataEmptyState from '@/shared/ui/DataEmptyState.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import { useListKeys } from '@/shared/ui/useListKeys.ts'
import { useWindowRows } from '@/shared/ui/useWindowRows.ts'
import type { ListEntry } from '@/shared/ui/useWindowRows.ts'

const props = withDefaults(
  defineProps<{
    items: WorkItemBrief[]
    links: PlanningEdge[]
    /** The filter in force, so a mark already in it offers to come out. */
    filter?: WorkFilter
    /** A goal's row says what it spent: the list's work is in the store the read answers for. */
    goalVolumes?: boolean
    /** What an agent's session is doing on each item with live work, by item id. */
    live?: Readonly<Record<string, LiveWork>>
    /**
     * The space's projects where a row names its own; null where the list draws no
     * «Project». Read as the list is made, as `tree` is: its host makes it again to change it.
     */
    projects?: readonly SpaceProject[] | null
    selectedId?: string | null
    /** The order the rows stand in, which the host keeps; in a tree, inside each container. */
    sort?: ViewSort
    /** The whole space, where each row's goal and stages are found; the rows' own by default. */
    spaceItems?: WorkItemBrief[]
    /**
     * The list grouped by goal or by project: the whole scope before the filter,
     * whether a filter is in force, which makes `items` what it let through, and the
     * space whose fold choices it keeps. Null for the flat list.
     */
    tree?: ListTreeScope | null
  }>(),
  { filter: () => EMPTY_WORK_FILTER, tree: null, sort: () => QUEUE_ORDER },
)

/** A mark asks for a filter; a row opens a card by its reference; a column header asks for an order. */
const emit = defineEmits<{ filter: [WorkFilterToken]; open: [string]; sort: [ViewSort] }>()

const { t, locale } = useI18n()

/** The items a row can stand for: in a tree, the path to a match as well. */
const source = computed(() => props.tree?.scope ?? props.items)
const stateName = useStandingName()
const space = () => props.spaceItems ?? source.value
const sorted = computed(() =>
  orderedWork(source.value, props.sort, stateName, { locale: locale.value, space: space() }),
)

/** The tree by goal shows where a row stands by its place, so it draws no «Goal and stage». */
const drawsGoal = !props.tree || props.tree.grouping === 'project'
/** The list by project names a row's project by its group. */
const projects = () => (props.tree?.grouping === 'project' ? null : (props.projects ?? null))
const drawsProject = Boolean(projects())
const columns = drawnColumns({ goal: drawsGoal, project: drawsProject })

const root = ref<HTMLElement | null>(null)
// The table's own width decides the fit: drawn from the rows, in a language and an order.
const order = () => `${locale.value} ${props.sort.key} ${props.sort.descending}`
/** What the reader asked the rows for. Another answer starts at its first row: rows found while
    the list stood scrolled began above its head. */
const asked = () => `${JSON.stringify(props.filter)} ${props.sort.key} ${props.sort.descending}`
watch(asked, () => root.value?.scrollTo({ top: 0 }), { flush: 'post' })
const { fit, level, measured, minimums, narrow, width } = useListFit(root, {
  filtered: () => !isWorkFilterEmpty(props.filter),
  order,
  rows: () => rows.value,
})

const tree = useListTreeRows({
  items: () => props.items,
  narrow: () => narrow.value,
  ordered: () => sorted.value,
  tree: () => props.tree,
})
const { cellTab, isGroup, isPath, matchingOf, nameId, rows, treeOf, underOf } = tree

const words = useListWords(() => source.value, tree.indentOf, space, projects)
const { goalCellOf, goalOf, projectCellOf, projectOf, updatedOf, widths } = words

// One listener each for the whole list rather than three on every row: a
// space of a thousand rows paid for three thousand of them on every opening.
// A group's row is named by its id where a card's is by its reference: it folds instead.
const openRow = (reference: string) =>
  tree.isGroup({ work_item_id: reference }) ? keys.toggle(reference) : emit('open', reference)
const keys = useListKeys(root, () => list, openRow, tree.focus)
const tabStop = (item: WorkItemBrief) => keys.tabStop(item.work_item_id)
const list = useWindowRows<WorkItemBrief>({
  columns: widths,
  key: (item) => item.work_item_id,
  // The Tab stop, whichever of these it is, and the row focus is in.
  pinned: () => [...keys.kept(), rows.value[0]?.work_item_id],
  root,
  rows: () => rows.value,
  ...tree.window,
})
const visitReferences = computed(() => [
  ...new Set(rows.value.filter((row) => !isGroup(row)).map((row) => row.reference)),
])
function captureVisit(reference: string): ListVisit | null {
  const box = root.value
  return box
    ? {
        reference,
        references: visitReferences.value,
        scroll: { top: box.scrollTop, left: box.scrollLeft },
      }
    : null
}
function restoreVisit(visit: ListVisit) {
  const box = root.value
  if (box)
    void restoreListFocus(
      box,
      visit,
      { visible: visitReferences.value, tree: tree.isTree },
      (reference) => {
        const index = rows.value.findIndex((row) => row.reference === reference)
        if (index >= 0) list.reveal(index)
      },
    )
}
const entries = computed(() => (measured.value ? list.entries.value : []))
/** Only the row whose card is open beside it is current; gaps carry no card. */
const currentRow = (entry: ListEntry<WorkItemBrief>) =>
  entry.kind !== 'gap' && entry.row.work_item_id === props.selectedId ? 'true' : undefined
const { rowCount } = list
const spend = useListGoalSpend(props, entries, tree)
const spendLine = spend.line

const runs = useListRuns({
  filter: () => props.filter,
  items: () => source.value,
  links: () => props.links,
  live: (item) => props.live?.[item.work_item_id] ?? null,
  narrow: () => narrow.value,
  onFilter: (token) => emit('filter', token),
  width,
})
const { fact, lead, priorityWord, readWidth, waiting, waitWords, word } = runs

const { STATE, STEPS } = ROW_FACETS

const folded = (key: SortKey) => isFolded(fit.value, key)
const showsTiming = () => props.sort.key === 'waiting'
const timingId = (item: WorkItemBrief) =>
  !tree.isTree && item.timing && showsTiming() ? `${nameId(item)}-timing` : undefined
/** A row's first cell, drawn with the row rather than as a component of its own. */
const refCell = listRefCell({ after: () => folded('priority'), glyph: lead, keys, timingId, tree })
const shownColumns = computed(() => columns.filter((column) => !folded(column.key)))
const groupCell = listGroupCell({ columns: () => shownColumns.value.length, keys, tree })
const foldedColumns = computed(() => columns.filter((column) => folded(column.key)))

/**
 * What a row depends on; walking a thousand rows redraws only the two focus moved
 * between. A row in a window is drawn again when its place moves.
 */
function memo(entry: ListEntry<WorkItemBrief>): unknown[] {
  if (entry.kind === 'gap') return [entry.height]
  const item = entry.row
  return [
    ...tree.memoOf(item),
    item,
    goalOf(item),
    list.held(item),
    tabStop(item),
    runs.entered.value === item.work_item_id,
    runs.expanded.value === item.work_item_id,
    spend.memoOf(item),
    waiting.value.get(item.work_item_id),
    waitWords(item),
    props.live?.[item.work_item_id],
    fit.value,
    readWidth.value,
    props.filter,
    props.sort.key,
    props.selectedId === item.work_item_id,
    locale.value,
    entry.index,
  ]
}
const rowClass = (entry: ListEntry<WorkItemBrief>) =>
  entry.kind === 'gap' ? 'list-gap' : ['list-row', { 'list-row-held': list.held(entry.row) }]
const gapOf = (gap: { height: number }) => `${gap.height}px`
/**
 * What a row says to a reader: in a flat list its place where a window is
 * drawn; in a tree, from `treeRows.ts`, its level, its place beside its
 * siblings and whether it is open, with its name and, as a path, what it is.
 */
function rowAttrs(entry: ListEntry<WorkItemBrief>) {
  if (entry.kind === 'gap') return { 'aria-hidden': true }
  const focus = {
    onFocusin: () => {
      runs.entered.value = entry.row.work_item_id
    },
    onFocusout: () => {
      runs.entered.value = undefined
    },
  }
  const row = treeOf(entry.row)
  if (!row) return { ...focus, 'aria-rowindex': entry.rowIndex }
  return {
    ...focus,
    ...treeRowAttrs(row, entry.rowIndex),
    'aria-description': tree.describedBy(row),
    'aria-labelledby': tree.labelledBy(entry.row),
    'data-id': row.id,
    'data-reference': tree.referenceOf(entry.row),
    'tabindex': tabStop(entry.row),
  }
}
const tableAttrs = computed(() =>
  tree.isTree
    ? treeGridAttrs({ rowCount: rowCount.value ?? 0, windowed: rowCount.value !== undefined })
    : { 'aria-rowcount': rowCount.value },
)
/** What a row prints under its title; «Goal › Stage» leads it where its column folded. */
const underTitle = listUnderTitle({
  fit: () => fit.value,
  folded,
  goal: (item) => (drawsGoal && folded('goal') ? goalOf(item) : ''),
  project: (item) => (drawsProject && folded('project') ? projectOf(item) : ''),
  runs,
  updated: words.updatedFactOf,
})

/** A row's words for the list's find, as the template below draws them. */
const said = listFindWords({
  drawsGoal,
  drawsProject,
  fit,
  runs,
  spend,
  showsTiming,
  tree,
  words,
  opened: (item) => (item.work_item_id === props.selectedId ? t('workItem.openedBeside') : ''),
})
defineExpose({ captureVisit, restoreVisit, visitReferences })
</script>

<template>
  <WorkItemListFind
    v-slot="{ finding }"
    :list="list"
    :root="root"
    :rows="rows"
    :words="said"
  >
    <div
      ref="root"
      class="work-item-list"
      :data-fit="fit"
    >
      <table
        class="list-table"
        v-bind="tableAttrs"
        data-hint-list="rows"
      >
        <caption class="visually-hidden">
          {{
            t('workItem.list.caption')
          }}
        </caption>
        <WorkItemListHead
          :columns="shownColumns"
          :minimums="minimums"
          :folded="foldedColumns"
          :level="level"
          :sort="props.sort"
          @sort="emit('sort', $event)"
        />
        <tbody>
          <tr
            v-for="entry in entries"
            :key="entry.key"
            :ref="list.measure"
            v-memo="[...memo(entry), finding]"
            v-bind="rowAttrs(entry)"
            :data-index="entry.index"
            :aria-current="currentRow(entry)"
            :class="rowClass(entry)"
          >
            <td
              v-if="entry.kind === 'gap'"
              class="list-gap-cell"
              :style="{ height: gapOf(entry) }"
            />
            <component
              :is="groupCell(entry.row)"
              v-else-if="isGroup(entry.row)"
            />
            <template v-else>
              <component
                :is="refCell(entry.row)"
                class="list-cell"
              />
              <td
                class="list-cell list-title"
                :tabindex="cellTab"
              >
                <span
                  :id="nameId(entry.row)"
                  v-work-item-title="entry.row.title"
                  v-tooltip.clipped="entry.row.title"
                  class="list-name"
                  :class="{ 'list-name-path': isPath(entry.row), 'two-lines': narrow && !finding }"
                />
                <span
                  v-if="entry.row.work_item_id === props.selectedId"
                  class="list-opened"
                  >{{ t('workItem.openedBeside') }}</span
                >
                <WorkItemListTreeWords
                  v-if="tree.isTree"
                  :matching="matchingOf(entry.row)"
                  :parent="underOf(entry.row)"
                />
                <component :is="underTitle(entry.row)" />
                <WorkItemTiming
                  v-if="entry.row.timing && showsTiming()"
                  :id="timingId(entry.row)"
                  :timing="entry.row.timing"
                  :tab-stop="tabStop(entry.row)"
                  state-first
                />
                <component :is="spendLine(entry.row)" />
              </td>
              <td
                v-if="drawsGoal && !folded('goal')"
                v-tooltip.clipped="goalOf(entry.row)"
                class="list-cell list-goal one-line"
                :tabindex="cellTab"
              >
                {{ goalCellOf(entry.row) }}
              </td>
              <td
                v-if="drawsProject && !folded('project')"
                v-tooltip.clipped="projectOf(entry.row)"
                class="list-cell list-project one-line"
                :tabindex="cellTab"
              >
                {{ projectCellOf(entry.row) }}
              </td>
              <td
                v-if="!folded('state')"
                class="list-cell"
                :tabindex="cellTab"
              >
                <component :is="fact(entry.row, STATE)" />
              </td>
              <td
                v-if="!folded('priority')"
                class="list-cell"
                :tabindex="cellTab"
              >
                <component :is="priorityWord(entry.row)" />
              </td>
              <td
                v-if="!folded('checklist')"
                class="list-cell list-steps"
                :tabindex="cellTab"
              >
                <component :is="word(entry.row, STEPS)" />
              </td>
              <td
                v-if="!folded('updated')"
                class="list-cell"
                :tabindex="cellTab"
              >
                {{ updatedOf(entry.row) }}
              </td>
            </template>
          </tr>
        </tbody>
      </table>
      <DataEmptyState
        v-if="!rows.length"
        :title="t('workItem.listEmpty')"
        compact
      />
    </div>
  </WorkItemListFind>
</template>

<style scoped>
/* A row focused from the keyboard stops below the sticky head rather than
   under it. Where a reference starts in its cell — the cell's inset and the
   two glyph slots before it — is declared here for the head, which starts the
   reference's heading there; the cells and the sorts share one inset, halved on a
   narrow list, as DESIGN.md says under «Work». */
.work-item-list {
  --space-list-inset: var(--space-3);
  --list-slot-size: var(--size-control-inline);
  --list-reference-start: calc(var(--space-list-inset) + var(--list-slot-size) + var(--space-1));

  position: relative;
  height: 100%;
  min-height: 0;
  background: var(--color-surface);
  overflow: auto;
  border-radius: var(--radius-card);

  /* Filtering can remove the vertical scrollbar without changing the table's usable width. */
  scrollbar-gutter: stable;
  scroll-padding-block: var(--size-control-height) var(--space-1);

  /* A forced palette clears the ground, and with it the list's bounds on the workspace. A
     border, outside the scroll: the sticky head lay over an outline drawn inside. */
  @media (forced-colors: active) {
    border: 1px solid currentcolor;
  }

  &[data-fit='narrow'] {
    --space-list-inset: var(--space-2);
    --list-slot-size: var(--space-4);
    --list-title-least: 16ch;
  }
}

.list-table {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
}

.list-steps {
  font-variant-numeric: tabular-nums;
}

/* The row the keyboard is on is marked as the row the pointer is over, and the
   whole row says it opens: a click anywhere on it opens the card. The folded
   facts are read, not followed, and keep the text cursor. */
.list-row {
  cursor: pointer;

  &:hover,
  &:focus-within {
    background: var(--color-surface-hover);
  }
}

.list-opened {
  display: block;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

/* A tree's row takes focus itself, and its ring stands inside it: outside, the
   list's scroll cut it at the edges. */
.list-row:focus-visible {
  outline-offset: calc(-1 * var(--size-focus-ring));
}

/* Drawn only for the widths it gives its columns: in a short list's first frame,
   and outside a long list's window. */
.list-row-held {
  visibility: collapse;
}

/* A gap stands for the rows a long list does not draw, as tall as they are. */
.list-gap-cell {
  padding: 0;
}

.list-cell {
  vertical-align: baseline;
  padding: var(--space-2) var(--space-list-inset);
  color: var(--color-text-muted);
  font: var(--font-line);
  white-space: nowrap;

  /* The number and the title are both read, and at the other columns' distance ran together. */
  .work-item-list:not([data-fit='narrow']) &:first-child {
    padding-inline-end: calc(var(--space-list-inset) + var(--space-2));
  }
}

/* Each cell draws the rule over its row and takes it out of its own inset, so a row stays on the
   four-pixel grid. On the row, collapsed borders gave half of the rule to the row above. */
.list-row > * {
  padding-block-start: calc(var(--space-2) - var(--space-hair));
  border-top: 1px solid var(--color-rule);
}

.list-title {
  /* 36 characters but in the narrowest fit (`useListFit.ts`), counting the cell's inset. */
  min-width: var(--list-title-least, 36ch);
  color: var(--color-text);
  font: var(--font-detail);
  overflow-wrap: anywhere;
  white-space: normal;
}

/* A path row's title in the quiet tone of finished work; the words after it say
   what the tone alone would not: how much under it matched. */
.list-name-path {
  color: var(--color-text-muted);
}

/* What stands under the title — the columns folded there, an open blocker, the labels — as
   one muted line of facts that wraps rather than running off the row. A fact does not wrap
   inside — a project's name, «Waiting on MAIN-12» — so the line takes the title's width
   rather than lending the table its own, and a fact longer than that ends in an ellipsis. */
.list-facts {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  align-items: center;
  padding-top: var(--space-1);
  color: var(--color-text-muted);
  font: var(--font-line);
  contain: inline-size;
}

/* A phone's row wraps a long fact inside. */
[data-fit='narrow'] .list-facts {
  font: var(--font-detail);
}

/* What a goal spent, while it is read: the line keeps its place. */
.list-facts-awaited {
  visibility: hidden;
}

.list-fact {
  min-width: 0;
}

/* Why a task is blocked, on a line of its own that is cut at the row's edge. */
.list-reason {
  flex: 1 0 100%;
}

/* The columns whose values run long stop at a measure, and the cell's padding is
   outside it; the cell is one line (`.one-line`), and the whole name or path is its
   hover while the cell cuts it. */
.list-goal,
.list-project {
  max-width: calc(var(--list-measure, 10rem) + 2 * var(--space-list-inset));
}

/* A wide window's room goes to the goal once the titles have theirs: its names were cut at the
   measure beside a title's column standing half empty. */
.list-goal {
  --list-measure: clamp(10rem, 10rem + (100cqi - 102rem) * 0.4, 26rem);
}
</style>
