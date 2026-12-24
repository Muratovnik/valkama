<script setup lang="ts">
/**
 * Work as the tree of rows (`useFoldedTree`, `TreeRowLead`, `useListKeys`), the list's own parts:
 * one Tab stop, ↑ ↓ through the rows, → opens a folded row, ← folds an open one or goes to its
 * parent, and Enter or a press anywhere on a row opens its card.
 *
 * Rows that share a parent stand in the order `items` has them. A row says its reference and
 * title, that it was found there and not planned (`found`), the open item it waits for
 * (`waiting`), where it stands, the day it closed and which client is at work on it. The card's
 * own item (`current`) is marked and opens nothing, since it is open already.
 *
 * Only a goal or a stage folds, and only where `folds` lets it: work found in a task always shows
 * under it.
 *
 * Each row carries `data-id`, `data-reference` and `data-open-reference`, which Back finds the row
 * a card was opened from by, and a found one `data-found`.
 */
import { computed, nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { dayFormat } from '@/widgets/work-item-inspector/utils/chainSummary.ts'

import FacetMarks from '@/entities/work-item/components/FacetMarks.vue'
import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'
import { WORK_ITEM_TREE } from '@/entities/work-item/utils/workTree.ts'

import type { ChainMember } from '@/shared/api/planningChainApi.ts'
import { treeGridAttrs, treeRowAttrs } from '@/shared/lib/treeRows.ts'
import { useFoldedTree } from '@/shared/lib/useFoldedTree.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import TreeRowLead from '@/shared/ui/TreeRowLead.vue'
import { useListKeys } from '@/shared/ui/useListKeys.ts'

/** What a row says: a member of a chain, or a goal or a stage over it, which closes no day here. */
type RowItem = Pick<
  ChainMember,
  'container_state' | 'kind' | 'open' | 'reference' | 'state' | 'title' | 'work_item_id'
> &
  Partial<Pick<ChainMember, 'claim_ref' | 'claim_state' | 'closed_at'>>

const props = withDefaults(
  defineProps<{
    items: readonly RowItem[]
    /** The table's name. */
    label: string
    /** The space the reader's folds are kept by. */
    space: string
    current?: string | null
    folds?: boolean
    /** The open item each waits for, by its id. */
    waiting?: ReadonlyMap<string, string>
    found?: (id: string) => boolean
    /** What an item stands under; null at the top. */
    parentOf: (id: string) => string | null
  }>(),
  { current: null, folds: true, found: () => false, waiting: () => new Map<string, string>() },
)
const emit = defineEmits<{ open: [reference: string] }>()

const { locale, t } = useI18n()

const place = computed(() => new Map(props.items.map((item, at) => [item.work_item_id, at])))
const tree = useFoldedTree<RowItem>({
  items: () => props.items,
  order: () => {
    const at = place.value
    return (left, right) => (at.get(left.work_item_id) ?? 0) - (at.get(right.work_item_id) ?? 0)
  },
  source: {
    id: (item) => item.work_item_id,
    isContainer: (item) => props.folds && WORK_ITEM_TREE.isContainer(item),
    isOpen: WORK_ITEM_TREE.isOpen,
    parentId: (item) => props.parentOf(item.work_item_id),
  },
  space: () => props.space,
})
const rows = computed(() => tree.rows.value)
/** Whether any row folds: without one, no row keeps room for an arrow, and the first level no indent. */
const arrows = computed(() => rows.value.some((row) => row.expanded !== null))
/** How deep a row's words are indented, or null for none. */
function indent(depth: number): number | null {
  if (arrows.value) return depth
  return depth > 0 ? depth - 1 : null
}
/** Where the work stands and the client at work on it, as a row of the list says both. */
const STANDING = ['state', 'holder'] as const

/** An item that waits says for what in the state's place, which its state does not say. */
const WAITING = ['readiness'] as const
const facetsOf = (id: string) => (props.waiting.has(id) ? WAITING : STANDING)
const contextOf = (id: string) => ({ waitingOn: props.waiting.get(id) ?? null })

const days = computed(() => dayFormat(locale.value))
const closedOn = (item: RowItem) =>
  item.closed_at ? days.value.format(new Date(item.closed_at)) : null

const root = ref<HTMLElement | null>(null)
function open(reference: string) {
  const current = props.items.find((item) => item.work_item_id === props.current)
  if (reference !== current?.reference) emit('open', reference)
}
const keys = useListKeys(
  root,
  () => ({
    count: () => rows.value.length,
    heightAt: (index) =>
      root.value?.querySelector<HTMLElement>(`tbody tr:nth-child(${index + 1})`)?.offsetHeight ?? 0,
    idAt: (index) => rows.value[index]?.id,
    placeOf: tree.placeOf,
    reveal: () => false,
  }),
  open,
  { kind: 'row', tree },
)
const tabStop = (id: string) => keys.tabStop(id)
const toggle = (id: string) => keys.toggle(id)
/** Absent rather than false: only the card's own row says anything of being current. */
const currentRow = (id: string) => (id === props.current ? true : undefined)

/** Absent rather than false: a planned row says nothing of being found. */
const foundRow = (id: string) => (props.found(id) ? true : undefined)

const nameOf = (id: string, part: string) => `${props.label}-${id}-${part}`.replaceAll(/\s+/gu, '-')

/** The row of an item, where it is shown, focused by Back; null where a fold hides it. */
async function reveal(reference: string): Promise<HTMLElement | null> {
  await nextTick()
  return (
    root.value?.querySelector<HTMLElement>(`tbody tr[data-reference="${CSS.escape(reference)}"]`) ??
    null
  )
}

defineExpose({ reveal })
</script>

<template>
  <div
    ref="root"
    class="chain-tree"
  >
    <table
      class="tree-table"
      :aria-label="label"
      v-bind="treeGridAttrs({ rowCount: rows.length + 1, windowed: false })"
    >
      <thead class="visually-hidden">
        <tr>
          <th scope="col">{{ t('workItem.chain.contents.work') }}</th>
          <th scope="col">{{ t('workItem.chain.contents.state') }}</th>
          <th scope="col">{{ t('workItem.chain.contents.closed') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in rows"
          :key="row.id"
          class="tree-row"
          v-bind="treeRowAttrs(row)"
          :style="{ '--tree-row-indent': (indent(row.depth) ?? -1) + 1 }"
          :aria-current="currentRow(row.id)"
          :aria-labelledby="`${nameOf(row.id, 'reference')} ${nameOf(row.id, 'title')}`"
          :data-id="row.id"
          :data-reference="row.item.reference"
          :data-open-reference="row.item.reference"
          :data-found="foundRow(row.id)"
          :tabindex="tabStop(row.id)"
        >
          <td
            class="tree-cell tree-work"
            tabindex="-1"
          >
            <span class="tree-work-line">
              <TreeRowLead
                v-if="indent(row.depth) !== null"
                class="tree-arrow"
                :depth="indent(row.depth) ?? 0"
                :expanded="row.expanded"
                :name="row.item.reference"
                @toggle="toggle(row.id)"
              />
              <span
                :id="nameOf(row.id, 'reference')"
                class="tree-reference"
                >{{ row.item.reference }}</span
              >
              <span
                :id="nameOf(row.id, 'title')"
                v-tooltip.clipped="row.item.title"
                v-work-item-title="row.item.title"
                class="tree-title one-line"
              />
              <span
                v-if="found(row.id)"
                class="tree-found"
                >{{ t('workItem.chain.found') }}</span
              >
            </span>
          </td>
          <td
            class="tree-cell tree-state"
            tabindex="-1"
          >
            <FacetMarks
              class="tree-marks"
              surface="list"
              :item="row.item"
              :facets="facetsOf(row.id)"
              :context="contextOf(row.id)"
              :tabbable="false"
            />
          </td>
          <td
            class="tree-cell tree-closed"
            tabindex="-1"
          >
            <span v-if="closedOn(row.item)">{{ closedOn(row.item) }}</span>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<style scoped>
.chain-tree {
  min-width: 0;
  container: chain-tree / inline-size;
}

/* A row's words stand on the section's edges and its fill's inset outside them. */
.tree-table {
  width: calc(100% + 2 * var(--space-fill-inset));
  margin-inline: calc(-1 * var(--space-fill-inset));
  border-collapse: collapse;
}

/* The state's column is as wide as its longest word, and the work takes the rest: a share of the
   width cut the word on a phone and left the column half empty beside a tab. A cell of no width
   of its own is what lets a title end in «…» instead of widening the table. */
.tree-work {
  width: 100%;
  max-width: 0;
}

.tree-state,
.tree-closed {
  white-space: nowrap;
}

/* The day closes the row on the section's edge, one under another. */
.tree-closed {
  color: var(--color-text-muted);
  font: var(--font-detail);
  font-variant-numeric: tabular-nums;
  text-align: end;
}

.tree-row {
  color: var(--color-text);
  font: var(--font-line);
  cursor: pointer;

  &:hover {
    background: var(--color-surface-hover);
  }

  &:focus-visible {
    outline: var(--size-focus-ring) solid var(--color-focus-ring);
    outline-offset: calc(-1 * var(--size-focus-ring));
  }

  &[aria-current] {
    background: var(--color-surface-active);
    cursor: default;

    & .tree-title {
      font-weight: 500;
    }
  }
}

.tree-cell {
  vertical-align: middle;
  height: var(--size-control-inline);
  padding: var(--space-1) var(--space-fill-inset);

  &:focus-visible {
    outline: var(--size-focus-ring) solid var(--color-focus-ring);
    outline-offset: calc(-1 * var(--size-focus-ring));
  }
}

.tree-work-line {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
}

/* The line's gap parts the arrow from the words, so a step of the indent sets a row's arrow
   under its parent's words. */
.tree-arrow {
  margin-inline-end: 0;
}

.tree-reference {
  flex: none;
  color: var(--color-text-muted);
  font-variant-numeric: tabular-nums;
}

.tree-title {
  min-width: 0;
}

.tree-found {
  flex: none;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

/* As tall as a state, whatever stands in its place, so every row is of one height. */
.tree-marks {
  min-block-size: var(--space-6);
}

/* The run of marks asks for its whole width: a mark that may end in «…» asked the table for less,
   and the number a row waits for was cut beside an empty stretch of the title's column. */
@container chain-tree (width >= 480px) {
  .tree-marks {
    inline-size: max-content;
  }
}

/* A phone's row has no room for the state and the day beside a title: they left it two or three
   letters. They stand on a line under it, where its reference starts, and the row is a finger's
   target. */
@container chain-tree (width < 480px) {
  .tree-row {
    /* Which step of the indent the row's words start at; the template writes it. */
    --tree-row-indent: 0;

    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-content: center;
    min-height: var(--size-control-target);
    padding-block: var(--space-1);
  }

  .tree-cell {
    height: auto;
    padding-block: 0;
  }

  .tree-work {
    grid-column: 1 / -1;
    width: auto;
    max-width: none;
  }

  .tree-state {
    /* Where the reference over it starts. */
    --tree-row-start: calc(var(--tree-row-indent) * var(--space-tree-step));

    padding-inline-start: calc(var(--space-fill-inset) + var(--tree-row-start));
  }
}
</style>
