<script setup lang="ts">
/**
 * The block half of `RichText`: paragraphs, headings, lists, quotes, code and tables, drawn
 * one way in a card, a comment, a question, a conversation and a file.
 *
 * The room between blocks is what groups them: a heading stands further from the text before
 * it than from the text it heads (`--space-text-*`), and a list inside a quote keeps the
 * rhythm of the text around it. A frame too wide for its content is a named stop on the
 * keyboard's way (`keyScroll`).
 *
 * A heading is drawn by its level and is a paragraph to a screen reader, since the section
 * this text stands in owns the outline. `outline` is a file read on its own, which owns it:
 * `under` stands under the reader's title, and `own` is under the file's first heading, which
 * the page made its title, so every section moves up a rank. The drawing is the same in each.
 */
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import { keyScroll } from '@/shared/lib/keyScroll.ts'
import { inlineWords } from '@/shared/lib/richText.ts'
import type { RichAlign, RichBlock, RichInline, RichListItem } from '@/shared/lib/richText.ts'
import CodeText from '@/shared/ui/CodeText.vue'
import RichInlines from '@/shared/ui/RichInlines.vue'

type List = Extract<RichBlock, { kind: 'list' }>

const props = withDefaults(
  defineProps<{
    blocks: readonly RichBlock[]
    /** The blocks stand in a list item, which is what lets their code reach past it. */
    inItem?: boolean
    outline?: 'own' | 'under'
  }>(),
  { inItem: false, outline: undefined },
)
defineOptions({ name: 'RichBlocks' })

type Table = Extract<RichBlock, { kind: 'table' }>
const { t } = useI18n()
/**
 * A Markdown table has no caption, so its head names it: the heads that say something, since
 * a table of counts leaves the one over its labels empty, and a head with none says "table".
 */
const tableFrame = (table: Table) => {
  const columns = table.header.map((cell) => inlineWords(cell).trim()).filter(Boolean)
  return columns.length
    ? t('textFrames.table', { columns: columns.join(', ') })
    : t('textFrames.tableBare')
}
type Code = Extract<RichBlock, { kind: 'code' }>
/** A fence that names its language names the frame too. */
const codeFrame = ({ language }: Code) =>
  language ? t('textFrames.codeIn', { language }) : t('textFrames.code')

const vKeyScroll = keyScroll
const id = useId()
const listTag = (list: List) => (list.ordered ? 'ol' : 'ul')
/** A list that starts anywhere but one says so; one that starts at one says nothing. */
const listStart = (list: List) => (list.ordered && list.start !== 1 ? list.start : undefined)
const isTask = (item: RichListItem) => item.checked !== null
const isDone = (item: RichListItem) => item.checked === true
/** The words of a task item, which name its checkbox. */
const itemId = (block: number, item: number) => `${id}-${block}-${item}`
function cellClass(align: RichAlign, cell: RichInline[]) {
  return {
    center: align === 'center',
    end: align === 'right',
    single: !/\s/u.test(inlineWords(cell)),
  }
}
/**
 * A paragraph that is bold from end to end and has text after it is a heading written without
 * its mark, as agents write many of them, so it takes a heading's room and not its rank.
 */
const isTitle = (block: RichBlock, index: number) =>
  block.kind === 'paragraph' &&
  index < props.blocks.length - 1 &&
  block.children.length === 1 &&
  block.children[0]?.kind === 'strong'
const titled = computed(() => props.blocks.map((block, index) => isTitle(block, index)))
type Heading = Extract<RichBlock, { kind: 'heading' }>
function headingTag({ level }: Heading) {
  if (!props.outline) return 'p'
  return `h${props.outline === 'own' ? Math.max(level - 1, 2) : level}`
}
</script>

<template>
  <div
    class="rich-blocks"
    :class="{ 'in-item': inItem }"
  >
    <template
      v-for="(block, index) in blocks"
      :key="index"
    >
      <p
        v-if="block.kind === 'paragraph'"
        class="rich-paragraph"
        :class="{ 'rich-title': titled[index] }"
      >
        <RichInlines :nodes="block.children" />
      </p>
      <component
        :is="headingTag(block)"
        v-else-if="block.kind === 'heading'"
        class="rich-heading"
        :class="`level-${block.level}`"
      >
        <RichInlines :nodes="block.children" />
      </component>
      <pre
        v-else-if="block.kind === 'code'"
        v-key-scroll="codeFrame(block)"
        class="rich-pre"
      ><CodeText :text="block.text" :language="block.language" /></pre>
      <blockquote
        v-else-if="block.kind === 'quote'"
        class="rich-quote"
      >
        <RichBlocks
          :blocks="block.children"
          :outline="outline"
          :in-item="inItem"
        />
      </blockquote>
      <component
        :is="listTag(block)"
        v-else-if="block.kind === 'list'"
        class="rich-list"
        :class="{ ordered: block.ordered }"
        :start="listStart(block)"
      >
        <li
          v-for="(item, position) in block.items"
          :key="position"
          class="rich-item"
          :class="{ task: isTask(item) }"
        >
          <input
            v-if="isTask(item)"
            class="rich-check"
            type="checkbox"
            :checked="isDone(item)"
            :aria-labelledby="itemId(index, position)"
            disabled
          />
          <RichBlocks
            :id="itemId(index, position)"
            :blocks="item.children"
            :outline="outline"
            in-item
          />
        </li>
      </component>
      <hr
        v-else-if="block.kind === 'rule'"
        class="rich-rule"
      />
      <div
        v-else-if="block.kind === 'table'"
        v-key-scroll="tableFrame(block)"
        class="rich-table-frame"
      >
        <table class="rich-table">
          <thead>
            <tr>
              <th
                v-for="(cell, column) in block.header"
                :key="column"
                class="rich-cell rich-head"
                :class="cellClass(block.align[column] ?? null, cell)"
              >
                <span class="rich-cell-words"><RichInlines :nodes="cell" /></span>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(row, line) in block.rows"
              :key="line"
            >
              <td
                v-for="(cell, column) in row"
                :key="column"
                class="rich-cell"
                :class="cellClass(block.align[column] ?? null, cell)"
              >
                <span class="rich-cell-words"><RichInlines :nodes="cell" /></span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </div>
</template>

<style scoped>
/* The one column is the container's width and no wider: code in a list item that reaches
   past it would otherwise widen the column, and every line of the item with it. */
.rich-blocks {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
}

.rich-paragraph,
.rich-heading {
  margin: 0;
  overflow-wrap: anywhere;
}

/* A heading is as large as the text it stands in, which is the host's to set, and is told by
   its weight and by the room before it: a size of its own outranked the card's. */
.rich-heading {
  font-weight: 600;

  &:is(.level-4, .level-5, .level-6) {
    font-weight: 500;
  }

  &:is(.level-5, .level-6) {
    color: var(--color-text-muted);
  }
}

.rich-pre {
  position: relative;
  padding: var(--space-3);
  margin: 0;
  font: var(--font-code);
  white-space: pre;
  background: var(--color-well);
  overflow-x: auto;
  border-radius: var(--radius-control);
}

/* Code in a list item reaches past the item's end as a top block of code does, as far as
   the host's `--rich-wide-reach` says and only as far as its longest line asks; it starts
   where the item does, so the list's indent holds. A card names no reach, and its code
   keeps the item's width. */
.rich-blocks.in-item > .rich-pre {
  justify-self: start;
  width: max-content;
  min-width: 100%;
  max-width: calc(100% + var(--rich-wide-reach, 0px));
}

/* A quote is set off by the same edge the step quote uses, and by its tone. */
.rich-quote {
  padding-inline-start: var(--space-3);
  margin: 0;
  border-inline-start: 1px solid var(--color-rule-strong);
  color: var(--color-text-muted);
}

/* The base stylesheet strips list markers for the interface's own lists; prose
   lists keep them. */
.rich-list {
  display: grid;
  gap: var(--space-text-item);
  padding-inline-start: var(--space-6);
  margin: 0;
  list-style: disc;

  &.ordered {
    list-style: decimal;
  }
}

.rich-item {
  display: list-item;
  min-width: 0;

  &.task {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: var(--space-2);
    align-items: baseline;
    margin-inline-start: calc(-1 * var(--space-6) + var(--space-1));
    list-style: none;
  }
}

.rich-check {
  margin: 0;
}

.rich-rule {
  margin: 0;
  border: 0;
  border-top: 1px solid var(--color-rule);
}

/* A wide table scrolls inside its own frame rather than widening the card. It holds words
   whole and scrolls sooner: a table squeezed to fit broke them mid-word. Each column asks for as much as its words take on one line and gives way only down to a
   measure a line of prose reads at, so the measure holds only in a table with no room for
   more: held always, it wrapped the words beside the empty half of their own column. A
   shorter column keeps its words' width, since one floor for every column set them all
   equal. A word longer than the measure — an identifier, a name — widens its column instead
   of breaking, as a table on a code host does: broken mid-word it read as two words and
   copied as none, and the frame scrolls already.

   Where the text stands in the middle of a wider panel its host says how far a table may run on
   past the text's end (`--rich-table-reach`). It starts where the text does, takes no more of
   that room than its columns ask for, and scrolls only once the room is spent. */
.rich-table-frame {
  position: relative;
  justify-self: start;
  width: min-content;
  min-width: 100%;
  max-width: calc(100% + var(--rich-table-reach, 0px));
  overflow-wrap: normal;
  overflow-x: auto;
}

.rich-cell-words {
  --rich-inline-wrap: normal;
  --rich-cell-measure: 32ch;

  display: block;
  min-width: calc-size(max-content, min(size, var(--rich-cell-measure)));

  /* A browser without `calc-size` holds every column to the measure. */
  @supports not (width: calc-size(auto, size)) {
    width: max-content;
    min-width: min-content;
    max-width: var(--rich-cell-measure);
  }

  /* On a phone that measure is the whole frame, and a column of labels set at it hid
     every column after it: beside others a column takes at most part of the text's
     width. A longer word still widens it. */
  .rich-cell:not(:only-child) > & {
    --rich-cell-measure: min(32ch, 60cqi);
  }
}

/* A frame that scrolls has its edge drawn where more of it is hidden, so a column cut there
   reads as one that goes on, at the top of a tall table too, far from its scrollbar. A line
   and not a shade, so a forced palette keeps it. */
.rich-table-frame,
.rich-pre {
  &[data-more~='start'] {
    border-inline-start: 2px solid var(--color-rule-strong);
  }

  &[data-more~='end'] {
    border-inline-end: 2px solid var(--color-rule-strong);
  }
}

.rich-table {
  min-width: 100%;

  /* Collapsed, a rule gave half of itself to the row above, and the row left the grid. */
  border-collapse: separate;
  border-spacing: 0;
}

.rich-cell {
  vertical-align: top;
  padding: var(--space-1) var(--space-2) calc(var(--space-1) - var(--space-hair));
  border-bottom: 1px solid var(--color-rule);
  text-align: start;
}

.rich-head {
  font-weight: 600;
}

.rich-cell.single {
  white-space: nowrap;
}

.rich-cell.center {
  text-align: center;
}

.rich-cell.end {
  text-align: end;
}

/* The rhythm, last so that it outweighs each block's own margin. A list inside an item
   follows the item's words as the next item would. */
.rich-blocks > * + * {
  margin-block-start: var(--space-text-block);
}

.rich-blocks.in-item > * + .rich-list {
  margin-block-start: var(--space-text-item);
}

.rich-blocks > * + :is(.rich-heading, .rich-title) {
  margin-block-start: var(--space-text-heading);
}

.rich-blocks > :is(.rich-heading, .rich-title) + * {
  margin-block-start: var(--space-text-headed);
}
</style>
