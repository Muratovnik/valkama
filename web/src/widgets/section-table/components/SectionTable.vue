<script setup lang="ts">
/**
 * A table that fills its section: the page's heading over it (`head`), its notes (the default
 * slot), and its frame, held to about the window's height and scrolling inside itself both ways.
 * Its column headings stay at the frame's visible top edge and the names heading its rows at its start, each
 * held there by the browser as the frame scrolls (`position: sticky`), and a row brought into view
 * by the focus stands clear of the heading row and of a total the page keeps at the bottom edge
 * (`foot`). A table shorter than that height stands at its own. It holds no words of its own: its
 * name, its columns' and what an empty table says are the page's. A tree's frame keeps its
 * scrollbar's room from the start (`tree`), so rows opened past its height move no column.
 *
 * Each column's heading sorts by it (`sort`, through the page's `useColumnSort`), and the sorted
 * column's heading is marked, in the ink of the figures with its arrow and a rule under it. A
 * column of figures is as wide as its figures need and the first column takes the rest. Whether
 * the columns fit the frame decides how the table stands, never the window's width
 * (`useTableFit`, its step on the root as `data-fit`): headings over figures on one line while
 * that keeps every column in the frame (`one`), on two once it would not (`two`), and every
 * column at the least that breaks no word where two lines still do not (`least`), the page
 * letting its own columns give way there; a page may keep its headings to two lines instead
 * (`least` off), with figures closer together at `close`. Where even that does not fit, a table
 * of figures scrolls sideways at `two` with `least` enabled, or at `close` without it. The
 * first column stays at the start while a full value fits beside it. With a `core`, the columns after it stay
 * reachable by scrolling and do not decide whether the table fits. A page whose cells may take more
 * lines asks to (`wrap`): where two lines over its figures do not fit, the table stands at
 * `wrap`, its headings as at `two` and the page's cells wrapped, before it scrolls; a page that
 * keeps its figures' words on one line until then says so in its own cells' rules.
 *
 * A page whose names keep their own width (`rest`, the Model section's ids, which are never cut)
 * lets the figures share what the names leave instead, each heading no narrower than its words.
 * What else a heading holds after its sort button is the page's (`heading`), such as the unseen
 * room of the longest name, which sets its column's least width as a heading cell does.
 *
 * The page's rows (`rows`) are rows of the table's body, each written with the cells the columns
 * name; a page whose rows are a tree's says so (`tree`). While the page has nothing to table yet
 * (`held`) the frame stays away and the page's `held` slot stands in its place. Asked to (`reveal`), the table brings itself into view with
 * the focus on it.
 *
 * The frame's height is the window's less what stands over the table, which the page says on the
 * table with `--size-section-table-over`. Where that hold is about the window's height and the
 * page around the table scrolls (`slack`), a table taller than it by less than a row stands at its
 * own height instead of scrolling by that sliver (`useHeldHeight`); a page whose layout gives the
 * frame its height exactly keeps it.
 *
 * A table of records read as words rather than compared as figures, as Agent decisions' (`stack`),
 * stands as one block a record as soon as its columns do not fit its frame (`data-fit="stack"`),
 * at any width: the cells of a row flow on lines one after another, a cell the page gives a line
 * of its own taking it, and over them, held at the frame's top, one compact choice of the order
 * stands in the headings' place (`SortChoice`): their sort buttons took two lines of a phone.
 * Stacked only on a phone, its frame showed «What was decided» past its edge at 1024
 * and 760. Such a table may leave its rows to the scroll of the page around it (`flow`), as the
 * waits of Analytics do, whose first rows are few: its headings, or the order's choice over the
 * blocks, then stay at the top of that scroll instead of a frame's.
 *
 * A page of many rows gives the table the first of them (`useFirstRows`) and says how many there
 * are (`more`): the way to the rest stands after the last row. A table lays every row out at each
 * step of a panel's edge, seen or not, and two hundred of them took three frames a step.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import type { SortMark } from '@/widgets/section-table/composables/useColumnSort.ts'
import { useHeldHeight } from '@/widgets/section-table/composables/useHeldHeight.ts'
import { useTableFit } from '@/widgets/section-table/composables/useTableFit.ts'
import type { TableFitRule } from '@/widgets/section-table/composables/useTableFit.ts'
import { useVisibleHead } from '@/widgets/section-table/composables/useVisibleHead.ts'

import ChartTable from '@/shared/ui/ChartTable.vue'
import ShowAllRows from '@/shared/ui/ShowAllRows.vue'
import SortChoice from '@/shared/ui/SortChoice.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = withDefaults(
  defineProps<{
    /** The columns, the first one's heading over the names; each sorts the rows by its column. */
    columns: readonly {
      key: string
      text: string
      chosen?: boolean
      core?: boolean
      numeric?: boolean
    }[]
    /** Nothing to table: the page's empty words stand in the frame's place. */
    empty: boolean
    /** What an empty table says. */
    emptyWords: { empty: string; emptyDescription?: string }
    /** The table's name: its caption, its frame's and the section's. */
    label: string
    /** The sorted column's mark, by its key. */
    marks: Partial<Record<string, SortMark>>
    /**
     * The page around it scrolls its rows, never a frame of its own, with its headings at the top
     * of that scroll. Only for a table that stands in its frame's width at every step (`stack`).
     */
    flow?: boolean
    /** The page has nothing to table yet: its `held` slot stands in the frame's place. */
    held?: boolean
    /** What changes what the table holds, which its headings' lines are measured again for. */
    holds?: readonly unknown[]
    /**
     * Where two lines over its figures do not fit, its columns come down to their least before it
     * scrolls; without it, its headings keep to two lines, its figures stand closer together and
     * what the page lets give way gives it (`close`), and only then it scrolls.
     */
    least?: boolean
    /** How many there are in all, while the page gives only the first rows (`useFirstRows`). */
    more?: number
    /** Which columns take the width the others leave: the names' first column, or the figures'. */
    rest?: 'figures' | 'names'
    /**
     * Its frame is held to about the window's height with the page around it scrolling: a table
     * taller than that by less than a row stands at its own height rather than scroll by less.
     */
    slack?: boolean
    /** Where its columns do not fit, each row stands as a block of its cells rather than scrolling. */
    stack?: boolean
    /** The rows are a tree's, every one of them drawn (`ChartTable`). */
    tree?: boolean
    /** Where two lines over its figures do not fit, the page's cells wrap before it scrolls. */
    wrap?: boolean
    /** What a heading's press does, in words, for each column's words. */
    sortWords: (column: string) => string
  }>(),
  {
    flow: false,
    held: false,
    holds: () => [],
    least: true,
    more: undefined,
    rest: 'names',
    slack: false,
    stack: false,
    tree: false,
    wrap: false,
  },
)
const emit = defineEmits<{
  /** The rest of the rows asked for. */
  more: []
  /** A column's heading pressed to sort by it. */
  sort: [column: string]
}>()
defineSlots<{
  /** The notes between the heading and the frame. */
  default?: () => unknown
  /** The table's foot, a `<tfoot>` the page writes. */
  foot?: () => unknown
  /** The page's heading over the table. */
  head?: () => unknown
  /** What a column's heading holds after its sort button. */
  heading?: (props: { column: { key: string } }) => unknown
  /** What stands in the frame's place while the page has nothing to table yet. */
  held?: () => unknown
  /** The rows of the table's body. */
  rows?: () => unknown
}>()

const root = ref<HTMLElement | null>(null)
const head = ref<HTMLTableSectionElement | null>(null)

/**
 * A table with figures has headings to give room, and scrolls with them on two lines where even
 * its least does not fit, or at its closest where it takes no least (`close`); one of words alone
 * stands as it is.
 */
const figures = computed(() => props.columns.some(({ numeric }) => numeric))
const rule = computed((): TableFitRule => {
  if (!figures.value) return { steps: ['one'], otherwise: 'one' }
  if (props.least) return { steps: ['one', 'two', 'least'], otherwise: 'two' }
  return { steps: props.wrap ? ['one', 'two'] : ['one', 'two', 'close'], otherwise: 'close' }
})
/** How it stands in its frame: the first step whose columns fit, else stacked or scrolling. */
const fit = useTableFit(root, [() => props.holds, () => props.held], () => {
  if (props.stack) return { ...rule.value, otherwise: 'stack' }
  return props.wrap ? { ...rule.value, otherwise: 'wrap' } : rule.value
})
useVisibleHead(head, () => fit.value === 'stack')
/** The order as one choice, for a table that stands as blocks: its orders and the one in force. */
const orders = computed(() => props.columns.map(({ key, text }) => ({ label: text, value: key })))
const order = computed(() => props.columns.find(({ key }) => props.marks[key])?.key ?? '')
const descending = computed(() => props.marks[order.value]?.aria === 'descending')
const direction = computed(() =>
  t(`workItem.viewMenu.${descending.value ? 'descending' : 'ascending'}.other`),
)
/** The heading the choice stands in. */
const firstKey = computed(() => props.columns[0]?.key)
/** What stands before that choice over the blocks. */
const { t } = useI18n()
const stackSort = computed(() =>
  fit.value === 'stack' ? t('workItem.viewMenu.sorting') : undefined,
)
/** A frame that would scroll up and down by less than a row stands at its table's height. */
useHeldHeight(root, [() => props.holds, () => props.held], () => props.slack)

/** Brings the table into view, its heading row at the top, with the focus on it. */
function reveal() {
  const table = root.value
  if (!table) return
  table.focus({ preventScroll: true })
  table.scrollIntoView({ block: 'start' })
}
defineExpose({ reveal })
</script>

<template>
  <section
    ref="root"
    class="section-table"
    tabindex="-1"
    :data-fit="fit"
    :data-rest="rest"
    :data-tree="tree"
    :data-stack="stack"
    :data-flow="flow"
    :aria-label="label"
  >
    <slot name="head" />
    <slot />
    <slot
      v-if="held"
      name="held"
    />
    <ChartTable
      v-else
      class="section-table-frame"
      :class="{ 'section-table-with-foot': $slots.foot }"
      :label="label"
      :empty="empty"
      :words="emptyWords"
      :tree="tree"
    >
      <thead
        ref="head"
        class="section-table-head"
        :data-stack-sort="stackSort"
      >
        <tr class="table-head">
          <th
            v-for="column in columns"
            :key="column.key"
            scope="col"
            class="chart-cell chart-heading"
            :data-numeric="Boolean(column.numeric)"
            :data-chosen="Boolean(column.chosen)"
            :data-core="column.core"
            :aria-sort="marks[column.key]?.aria"
          >
            <button
              v-tooltip.clipped="column.text"
              type="button"
              class="table-sort reach-grow"
              :aria-description="sortWords(column.text)"
              @click="emit('sort', column.key)"
            >
              {{ column.text }}
              <VIcon
                v-if="marks[column.key]"
                class="table-sort-icon"
                :name="marks[column.key]?.icon ?? 'arrow-down'"
                :size="12"
              />
            </button>
            <SortChoice
              v-if="stack && column.key === firstKey"
              class="table-order"
              :chosen="order"
              :descending="descending"
              :direction="direction"
              :options="orders"
              @sort="(key) => emit('sort', key)"
            />
            <slot
              name="heading"
              :column="column"
            />
          </th>
        </tr>
      </thead>
      <tbody class="section-table-body">
        <slot name="rows" />
      </tbody>
      <slot name="foot" />
      <template #after>
        <ShowAllRows
          v-if="more"
          class="section-table-more"
          :count="more"
          @press="emit('more')"
        />
      </template>
    </ChartTable>
  </section>
</template>

<style scoped src="@/shared/ui/chartTable.css"></style>

<style scoped>
/* The heading, the notes and the frame, top to bottom, each as tall as it is. Its headings ask it
   how wide it is. Focused from a link to it, it rings itself inside its edge. */
.section-table {
  --section-table-inset: 0;
  --section-table-figure-size: 1px;

  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  min-width: 0;
  container-type: inline-size;

  &:focus-visible {
    outline-offset: var(--space-half);
  }
}

/* The frame is held to the window's height, less what stands over the table and its own heading
   (`--size-section-table-over`, which the page declares on the table), so in Analytics at
   1280×800 and 1440×900 the table and its heading row stand in the window together; it scrolls inside itself
   both ways. A shorter table stands at its own height. Its heading row and a total stay at its
   edges and its names at its start, held by the browser as it scrolls: moved by the panel's scroll
   through a view timeline instead, they lagged a frame behind the rows and shook. The room kept at
   its edges (`scroll-padding`) covers the visible heading (`useVisibleHead`) and a total, or the
   page's foot where it holds more (`--size-section-table-foot`), so a row the focus brings into
   view stands clear of both. A table taller than its hold by less than a row is given that row's
   room (`--section-table-slack`, `useHeldHeight`), so the frame never scrolls by less. */
.section-table-frame {
  --section-table-slack: 0px;

  position: relative;
  max-block-size: var(
    --size-section-table-limit,
    calc(100dvh - var(--size-section-table-over, 13rem) + var(--section-table-slack, 0px))
  );
  overflow: auto;
  scroll-padding-block-start: 4rem;

  &.section-table-with-foot {
    scroll-padding-block-end: var(--size-section-table-foot, 3rem);
  }
}

/* Its rows in the scroll of the page around it: a frame that scrolled nothing still held the
   headings, which left the window with the first rows. A link the keyboard brings into view stands
   clear of them. */
.section-table[data-flow='true'] {
  & .section-table-frame {
    --section-table-head-room: 4rem;

    min-inline-size: 0;
    max-block-size: none;
    overflow: visible;
  }

  & :slotted(:any-link) {
    scroll-margin-block-start: var(--section-table-head-room);
  }
}

/* A tree's rows open and close in place, so its frame keeps its scrollbar's room whether its rows
   are taller than it or not: opening them past its height brings the scrollbar into room already
   kept, and no column moves. Taken from the names' column as the bar came, that room moved every
   figure of «Context composition» 10px left at 1280 and 1024, and back as the rows closed. */
.section-table:is([data-tree='true'], [data-stack='true']) .section-table-frame {
  scrollbar-gutter: stable;
}

/* Before a tree's titles have to shrink, use the dense table gap and short indent. */
.section-table[data-tree='true'][data-fit='least'] .section-table-frame {
  --space-tree-step: var(--space-4);
  --chart-table-padding-reduced: var(--space-2);
}

/* The way to the rest of the rows, after the last one in the frame's scroll, at the names' edge. */
.section-table-more {
  position: sticky;
  inset-inline-start: calc(var(--space-3) - var(--space-2));
  margin-block: var(--space-2);
}

/* The heading row over the rows, the names' corner over both. */
.table-head .chart-cell {
  position: sticky;
  inset-block-start: var(--section-table-inset);
  z-index: 3;
  background: var(--color-chart-table-ground, var(--color-canvas));
  box-shadow: inset 0 -1px var(--color-rule);

  &:first-child {
    z-index: 4;
  }
}

/* A heading that sorts: the heading's own words, pressed as a whole, with the way it runs. */
.table-sort {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  min-block-size: 0;
  padding: 0;
  border: 0;
  color: inherit;
  font: inherit;
  text-align: inherit;
  background: none;
  cursor: pointer;

  [data-numeric='true'] > & {
    justify-content: flex-end;
  }
}

/* The column the rows are sorted by: its heading in the ink of the figures, with its arrow and a
   rule under it, so the order reads without the hint. */
.table-head .chart-heading[aria-sort] {
  color: var(--color-text);
  box-shadow: inset 0 -2px var(--color-text-muted);
}

/* A chosen column, such as the measure, in the ink the figures of a chart are read in. */
.chart-cell[data-chosen='true'] {
  color: var(--color-text);
}

/* A row is one line: each figure and its heading take what they need, the first column the rest.
   Where the headings on one line would widen the table past its frame, they take a second line
   instead (`fit`). */
.chart-cell[data-numeric='true'] {
  inline-size: var(--section-table-figure-size);
}

.chart-heading[data-numeric='true'] {
  min-inline-size: 0;
  white-space: nowrap;
}

/* Where the figures take what the names leave (`rest`), a column of figures takes its share. */
.section-table[data-rest='figures'] .chart-cell[data-numeric='true'] {
  inline-size: auto;
}

/* The headings over figures on two lines, each column at its least: the frame of a narrower table,
   or headings longer than its frame has room for on one line. A figure then stands inside the
   frame's edge rather than past it. Where the least would leave the table a sliver past its
   frame, the headings give it (`ChartTable`). The page's cells wrapped (`wrap`), they stand so
   as well. */
.section-table:is([data-fit='two'], [data-fit='close'], [data-fit='wrap'])
  .chart-heading[data-numeric='true'] {
  min-inline-size: calc(7em - var(--chart-table-give, 0px));
  white-space: normal;
}

/* Where the headings keep to two lines and the table still runs past its frame (`close`), the
   figures stand closer together: each column of figures keeps the room at its end that sets it
   off from the frame's edge and the next column, and gives up most of the room at its start: at
   their full room six columns of costs ran past the 601px frame of the side panel of every
   value, with no words to give. The page's own columns give way at this step too. */
.section-table[data-fit='close'] {
  .chart-heading[data-numeric='true'],
  :slotted(.chart-cell[data-numeric='true']) {
    padding-inline-start: var(--space-1);
  }
}

/* Where two lines still leave a column past the frame, each heading over figures is as narrow as
   its longest word, which it never breaks: at 1280 in Russian the goals of Volumes kept «Закрыто»
   and «При принятии» at 7em, 18px wider than their words, with «Осталось ≈» past the frame. */
.section-table[data-fit='least'] .chart-heading[data-numeric='true'] {
  white-space: normal;
}

/* The order as one choice stands over blocks alone. */
.section-table:not([data-fit='stack']) .table-order {
  display: none;
}

/* A table of records as words whose columns do not fit (`stack`): each row a block whose cells
   flow on lines, the heading row a line of the order's choice that stays at the frame's top. */
.section-table[data-fit='stack'] :is(.section-table-head, .section-table-body) {
  display: block;
}

.section-table[data-fit='stack'] .section-table-head {
  position: sticky;
  inset-block-start: var(--section-table-inset, 0);
  z-index: 3;
  display: flex;
  gap: var(--space-2);
  align-items: center;
  padding-block: var(--space-1);
  background: var(--color-chart-table-ground, var(--color-canvas));
  box-shadow: inset 0 -1px var(--color-rule);
}

/* The label and the choice share their line: over it, it took a line of a phone's few. */
.section-table-head[data-stack-sort]::before {
  content: attr(data-stack-sort) / '';
  flex: none;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.section-table[data-fit='stack'] .table-head {
  display: flex;

  & .chart-cell {
    position: static;
    inline-size: auto;
    min-inline-size: 0;
    padding: 0;
    box-shadow: none;
  }

  & :is(.table-sort, .chart-cell:not(:first-child)) {
    display: none;
  }
}

.section-table[data-fit='stack'] .section-table-body > :slotted(*) {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
  padding: var(--space-2) var(--space-3);
}

.section-table[data-fit='stack'] :slotted(.chart-cell) {
  position: static;
  min-inline-size: 0;
  padding: 0;
  background: none;
}
</style>
<style scoped src="@/shared/ui/reach.css"></style>
