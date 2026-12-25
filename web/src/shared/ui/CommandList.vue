<script
  setup
  lang="ts"
  generic="
    Item extends {
      detail: string
      key: string
      title: string
      disabled?: boolean
      reference?: string
      runs?: readonly TextRun[]
    }
  "
>
/**
 * A search field over a list of results that Enter, the arrows and a pointer
 * choose from.
 *
 * A result reads as one line where the list is wide — its marks, its
 * reference, its title, and its detail at the end — and in the same order on
 * a phone, the detail under the title. The host may draw marks before the reference
 * (`lead`) and draw the detail itself (`detail`), from the result it gave. What adds rows to the
 * end of the list stands after it (`after`), where the reader is when they have read it. A result whose
 * title the host has cut into runs (`runs`, a work item's title by `titleRuns`) is drawn in
 * them, its code as code; any other title is drawn as the text it is. A title or detail the
 * row cuts shows whole under the pointer, and the ones it cuts together on the row a key
 * highlights, as focus on a row shows them (`focusAnchorOf`, `cutTogetherOf`): focus stays in the
 * field, which names that row.
 */
import { computed, onMounted, useId, useTemplateRef, watch } from 'vue'

import { ListboxContent, ListboxFilter, ListboxItem, ListboxRoot } from 'reka-ui'

import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { vSlashBreaks } from '@/shared/ui/slashBreaks.ts'
import { vTextRuns } from '@/shared/ui/textRuns.ts'
import type { TextRun } from '@/shared/ui/textRuns.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const props = withDefaults(
  defineProps<{
    items: readonly Item[]
    label: string
    loading: boolean
    placeholder: string
    query: string
    resultsLabel: string
    /**
     * Start a new set of rows on its first one, so Enter opens it. False when
     * the first row is not what was asked for and Enter must not take it.
     */
    highlightFirst?: boolean
    invalid?: boolean
  }>(),
  { highlightFirst: true, invalid: false },
)
const emit = defineEmits<{
  'aim': [key: string]
  'select': [key: string]
  'submit': []
  'update:query': [value: string]
}>()
const resultsId = useId()
const feedbackId = useId()
const busyMark = computed(() => props.loading || undefined)
const invalidMark = computed(() => props.invalid || undefined)
const root = useTemplateRef<{ highlightFirstItem: () => void }>('root')
const field = useTemplateRef<{ $el: unknown }>('field')
let highlightedKey = ''
function focusInput() {
  const input = field.value?.$el
  if (input instanceof HTMLInputElement) placeFocus(input)
}

// A list mounts again each time it opens, and the query it kept stays in the
// field. Selected, the next keystroke replaces it; left at the caret it was
// extended, so "MAIN-12" plus "MAIN-7" became one string that matched nothing.
onMounted(() => {
  emit('aim', '')
  const input = field.value?.$el
  if (input instanceof HTMLInputElement) input.select()
})

// Reka highlights the first row as the query is typed, but the rows arrive
// after the keystroke, so it highlighted nothing and Enter opened nothing until
// an arrow key was pressed. A new set of rows starts on its first one.
watch(
  () => props.items.map((item) => item.key).join('\n'),
  (keys, previous) => {
    if (keys.startsWith(`${previous}\n`)) return
    highlightedKey = ''
    emit('aim', '')
    if (keys && props.highlightFirst) root.value?.highlightFirstItem()
  },
  { flush: 'post' },
)

function aimWithKey(event: KeyboardEvent) {
  if (
    event.defaultPrevented &&
    !event.isComposing &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    highlightedKey
  )
    emit('aim', highlightedKey)
}

function rememberHighlight(row?: { value: unknown }) {
  highlightedKey = typeof row?.value === 'string' ? row.value : ''
}

function leave() {
  highlightedKey = ''
  emit('aim', '')
}

/**
 * Enter that no row took: Reka stops the event when a row is highlighted, so
 * one that reaches the root found none — the rows are still loading, or the
 * pointer left the list and took the highlight with it. Only the search field
 * submits: a button in the feedback slot keeps its own Enter.
 */
function submit(event: KeyboardEvent) {
  if (!(event.target instanceof HTMLInputElement)) return
  if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
  event.preventDefault()
  emit('submit')
}
const disabledMark = (item: Item) => item.disabled || undefined
const optionLabel = (item: Item) =>
  item.disabled === undefined ? undefined : [item.title, item.detail].filter(Boolean).join(' · ')

defineExpose({ focusInput })
</script>

<template>
  <ListboxRoot
    ref="root"
    class="command-list"
    :highlight-on-hover="true"
    @highlight="rememberHighlight"
    @leave="leave"
    @keydown.enter="submit"
  >
    <ListboxFilter
      ref="field"
      class="command-input"
      role="combobox"
      aria-autocomplete="list"
      aria-expanded="true"
      autocomplete="off"
      :model-value="query"
      :aria-label="label"
      :placeholder="placeholder"
      :aria-controls="resultsId"
      :aria-describedby="feedbackId"
      :aria-invalid="invalidMark"
      :auto-focus="true"
      @keydown.up.down.home.end="aimWithKey"
      @update:model-value="emit('update:query', $event)"
    />
    <slot name="mode" />
    <slot
      :id="feedbackId"
      name="feedback"
    />
    <ListboxContent
      :id="resultsId"
      class="command-results"
      :aria-label="resultsLabel"
      :aria-busy="busyMark"
    >
      <ListboxItem
        v-for="item in items"
        :key="item.key"
        class="command-result"
        :value="item.key"
        :disabled="item.disabled"
        :aria-disabled="disabledMark(item)"
        :aria-label="optionLabel(item)"
        @pointermove="emit('aim', item.key)"
        @select.prevent="!item.disabled && emit('select', item.key)"
      >
        <span class="command-head">
          <slot
            name="lead"
            :item="item"
          />
          <span
            v-if="item.reference"
            class="command-reference"
            >{{ item.reference }}</span
          >
        </span>
        <span
          v-if="item.runs"
          v-text-runs="item.runs"
          v-tooltip.clipped="item.title"
          class="command-title"
        />
        <span
          v-else
          v-slash-breaks="item.title"
          v-tooltip.clipped="item.title"
          class="command-title"
        />
        <span
          v-tooltip.clipped="item.detail"
          class="command-detail one-line"
        >
          <slot
            name="detail"
            :item="item"
            >{{ item.detail }}</slot
          >
        </span>
        <slot
          name="context"
          :item="item"
        />
      </ListboxItem>
    </ListboxContent>
    <slot name="after" />
  </ListboxRoot>
</template>

<style scoped src="./highlightedRow.css"></style>

<style scoped>
.command-list {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.command-input {
  width: 100%;
  padding: var(--space-3);
  border: 1px solid var(--color-rule-strong);
  color: var(--color-text);
  font-size: var(--font-size-interface);
  background: var(--color-control-surface);
  border-radius: var(--radius-control);

  &:focus-visible {
    outline: var(--size-focus-ring) solid var(--color-focus-ring);
    outline-offset: var(--space-half);
  }

  &[aria-invalid='true'] {
    border-color: var(--color-text-muted);
    outline: 1px solid var(--color-text-muted);
    outline-offset: -2px;

    &:focus-visible {
      border-color: var(--color-focus-ring);
    }
  }
}

/* Results share their columns, so every reference and title starts where the
   one above it does. The list is the one part that scrolls: it leaves the rest of a dialog at the
   window's top (86dvh, `OverlayHost`) its room, or in a low window the dialog scrolled too and
   cut its last line, the keys. */
.command-results {
  position: relative;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--space-1) var(--space-3);
  max-height: max(10rem, min(45dvh, 440px, 86dvh - 23rem));
  overflow-y: auto;
  overscroll-behavior: contain;
  container-type: inline-size;

  &:empty {
    display: none;
  }
}

/* The marks and the reference, the title beside them, and the detail under the title from its
   edge, its words wrapping rather than cut. Beside the title, the state and the project of every
   row took a third of the list, the titles kept 195px of 590 and most were cut; before the title,
   the detail read first, as a state label in a card's head does. */
.command-result {
  display: grid;
  grid-template-areas:
    'head title'
    '. detail';
  grid-template-columns: subgrid;
  grid-column: 1 / -1;
  gap: var(--space-1) var(--space-3);
  align-items: baseline;
  min-width: 0;
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-control);
  cursor: pointer;

  &[data-disabled] {
    color: var(--color-text-muted);
    cursor: default;
  }

  &[data-highlighted] {
    background: var(--color-surface-hover);
  }
}

/* A command has no reference, and what it says besides its name is a word or two: they stand at
   the row's end, and a command stays one line. */
@container (width >= 560px) {
  .command-results:not(:has(.command-reference)) {
    grid-template-columns: auto minmax(0, 1fr) auto;

    .command-result {
      grid-template-areas: 'head title detail';
    }
  }
}

/* The marks centre on the reference, and the reference stands on the first line of the title
   by its baseline: the head hands on the baseline of the one item that takes part in baseline
   alignment, not its first mark's lower edge. Centred in the row, the reference hung between
   the two lines of a long title. */
.command-head {
  display: inline-flex;
  grid-area: head;
  gap: var(--space-2);
  align-items: center;
  align-self: baseline;
  white-space: nowrap;
}

/* Two lines, then an ellipsis: a long title is a row, not a paragraph, and the
   whole of it stays the option's accessible name. Pointed at while cut, its whole
   words are laid over both lines (`v-tooltip.clipped`). */
.command-title {
  display: -webkit-box;
  grid-area: title;
  font: var(--font-name);
  overflow-wrap: anywhere;
  overflow: hidden;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}

.command-detail {
  grid-area: detail;
  min-width: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
  white-space: normal;
}

.command-reference {
  align-self: baseline;
  color: var(--color-text);
}
</style>
