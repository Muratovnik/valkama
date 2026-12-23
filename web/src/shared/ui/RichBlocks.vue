<script setup lang="ts">
/**
 * The block half of `RichText`: paragraphs, lists, quotes, code and tables.
 *
 * One container and one gap between its blocks, so a list inside a quote keeps
 * the rhythm of the text around it. A heading is a paragraph in the strong
 * weight: the section this text stands in owns the outline (see `richText.ts`).
 *
 * `--rich-line-limit` is the longest line the host lets the words run to, a card's reading line.
 * It holds paragraphs and headings wherever they stand, and never a table or a code sample; a
 * picture's own largest width is under it. A host that names none gives the words its whole width.
 *
 * `document` is a whole Markdown file read on its own, which owns its outline: a
 * heading is a heading there, at the level `parseRichDocument` gave it, a frame too
 * wide for its content is a named stop on the keyboard's way (`keyScroll`), and a table's
 * columns take the width their words ask for. A card never passes it, and nothing it draws
 * changes.
 */
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'

import { keyScroll } from '@/shared/lib/keyScroll.ts'
import { inlineWords } from '@/shared/lib/richText.ts'
import type { RichAlign, RichBlock, RichInline, RichListItem } from '@/shared/lib/richText.ts'
import RichInlines from '@/shared/ui/RichInlines.vue'

type List = Extract<RichBlock, { kind: 'list' }>

const props = withDefaults(
  defineProps<{
    blocks: readonly RichBlock[]
    document?: boolean
    /** The blocks stand in a list item, which is what lets their code reach past it. */
    inItem?: boolean
    keepTableWords?: boolean
  }>(),
  { document: false, inItem: false, keepTableWords: false },
)
defineOptions({ name: 'RichBlocks' })

type Table = Extract<RichBlock, { kind: 'table' }>
const { t } = useI18n()
/**
 * A Markdown table has no caption, so its head names it: the heads that say something, since
 * a table of counts leaves the one over its labels empty, and a head with none says "table".
 */
const tableFrame = (table: Table) => {
  if (!props.document && !props.keepTableWords) return false
  const columns = table.header.map((cell) => inlineWords(cell).trim()).filter(Boolean)
  return columns.length
    ? t('textFrames.table', { columns: columns.join(', ') })
    : t('textFrames.tableBare')
}
type Code = Extract<RichBlock, { kind: 'code' }>
/** A fence that names its language names the frame too. */
const codeFrame = ({ language }: Code) =>
  props.document && (language ? t('textFrames.codeIn', { language }) : t('textFrames.code'))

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
    single: (props.document || props.keepTableWords) && !/\s/u.test(inlineWords(cell)),
  }
}
type Heading = Extract<RichBlock, { kind: 'heading' }>
const headingTag = (heading: Heading) => `h${heading.level ?? 2}`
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
      >
        <RichInlines :nodes="block.children" />
      </p>
      <component
        :is="headingTag(block)"
        v-else-if="block.kind === 'heading' && document"
        class="rich-document-heading"
        :class="`level-${block.level ?? 2}`"
      >
        <RichInlines :nodes="block.children" />
      </component>
      <p
        v-else-if="block.kind === 'heading'"
        class="rich-paragraph rich-heading"
      >
        <RichInlines :nodes="block.children" />
      </p>
      <pre
        v-else-if="block.kind === 'code'"
        v-key-scroll="codeFrame(block)"
        class="rich-pre"
        >{{ block.text }}</pre>
      <blockquote
        v-else-if="block.kind === 'quote'"
        class="rich-quote"
      >
        <RichBlocks
          :blocks="block.children"
          :document="document"
          :keep-table-words="keepTableWords"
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
            :document="document"
            :keep-table-words="keepTableWords"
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
        :class="{ 'keeps-words': document || keepTableWords }"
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
  gap: var(--space-2);
  min-width: 0;
}

.rich-paragraph {
  max-inline-size: var(--rich-line-limit, none);
  margin: 0;
  overflow-wrap: anywhere;
}

.rich-heading {
  font-weight: 600;
}

/* A file's own outline, a step apart per level and all under the viewer's title. */
.rich-document-heading {
  margin: 0;
  font: var(--font-heading);
  overflow-wrap: anywhere;

  &.level-3 {
    font-weight: 500;
  }

  &:is(.level-4, .level-5, .level-6) {
    font: var(--font-label);
  }

  &:is(.level-5, .level-6) {
    font-weight: 500;
  }

  &.level-6 {
    color: var(--color-text-muted);
  }
}

.rich-pre {
  position: relative;
  padding: var(--space-2) var(--space-3);
  margin: 0;
  font: var(--font-code);
  white-space: pre;
  background: var(--color-surface-recess);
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
  gap: var(--space-1);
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

/* A wide table scrolls inside its own frame rather than widening the card. The reading
   profile holds words whole and scrolls sooner: a table squeezed to fit broke them mid-word. Each
   column there asks for as much as its words take on one line and gives way only down to a
   measure a line of prose reads at, so the measure holds only in a table with no room for
   more: held always, it wrapped the words beside the empty half of their own column. A
   shorter column keeps its words' width, since one floor for every column set them all
   equal. A word longer than the measure — an identifier, a name — widens its column instead
   of breaking, as a table on a code host does: broken mid-word it read as two words and
   copied as none, and the frame scrolls already. */
.rich-table-frame {
  position: relative;
  max-width: 100%;
  overflow-x: auto;

  &.keeps-words {
    overflow-wrap: normal;

    & .rich-cell-words {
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
    }

    & .rich-cell.single {
      white-space: nowrap;
    }

    /* On a phone that measure is the whole frame, and a column of labels set at it hid
       every column after it: beside others a column takes at most part of the text's
       width. A longer word still widens it. */
    & .rich-cell:not(:only-child) > .rich-cell-words {
      --rich-cell-measure: min(32ch, 60cqi);
    }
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

.rich-cell.center {
  text-align: center;
}

.rich-cell.end {
  text-align: end;
}
</style>
