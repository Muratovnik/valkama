<script setup lang="ts">
/**
 * The immutable patch, with old and new coordinates. In Review, mouse and arrow keys
 * also select source lines. Each data-change row carries its revision coordinates in data-lines.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { patchLines, pickedLines } from '@/entities/work-item/utils/reviewLines.ts'
import { addNote, noteKey } from '@/entities/work-item/utils/reviewNotes.ts'

import ToggleChip from '@/shared/ui/ToggleChip.vue'
import VButton from '@/shared/ui/VButton.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{
  base: string
  commit: string
  itemId: string
  patch: string
  path: string
  project: string
  space?: string
}>()
const { t } = useI18n()
const pre = ref<HTMLElement | null>(null)
const rows = computed(() => patchLines(props.patch))
const lineNumbers = (row: (typeof rows.value)[number]) =>
  [row.old ?? '', row.new ?? ''].map((value) => String(value).padStart(4)).join(' ')
function changeKind(row: (typeof rows.value)[number]) {
  if (row.hunk === undefined) return 'meta'
  if (row.old === undefined) return 'added'
  if (row.new === undefined) return 'removed'
  return 'context'
}
const first = ref(-1)
const last = ref(-1)
const entered = ref('')
const quote = ref(false)
const message = ref('')
const selection = computed(() =>
  first.value < 0 ? null : pickedLines(rows.value, first.value, last.value),
)
function indexOf(node: Node | null) {
  const element = node instanceof Element ? node : node?.parentElement
  const row = element?.closest<HTMLElement>('[data-patch-index]')
  return row && pre.value?.contains(row) ? Number(row.dataset.patchIndex) : -1
}
function pick(start: number, end: number) {
  const chosen = start >= 0 && end >= 0 && pickedLines(rows.value, start, end)
  if (!chosen) {
    first.value = -1
    last.value = -1
    quote.value = false
    return
  }
  first.value = start
  last.value = end
  quote.value = false
  message.value = ''
}
function point(event: MouseEvent) {
  const selected = document.getSelection()
  if (selected && !selected.isCollapsed) {
    pick(indexOf(selected.anchorNode), indexOf(selected.focusNode))
  } else {
    const at = indexOf(event.target as Node)
    pick(at, at)
  }
}
function key(event: KeyboardEvent) {
  if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return
  event.preventDefault()
  const delta = event.key === 'ArrowDown' ? 1 : -1
  const edge = delta > 0 ? 0 : rows.value.length - 1
  let at = last.value < 0 ? edge : last.value + delta
  while (at >= 0 && at < rows.value.length && !rows.value[at]?.hunk) at += delta
  pick(event.shiftKey && first.value >= 0 ? first.value : at, at)
  pre.value
    ?.querySelector(`[data-patch-index="${last.value}"]`)
    ?.scrollIntoView?.({ block: 'nearest' })
}
function add() {
  const picked = selection.value
  if (!props.space || !picked || !entered.value.trim()) return
  const ok = addNote(noteKey(props.space, props.itemId), {
    project: props.project,
    commit: props.commit,
    base: props.base,
    path: props.path,
    side: picked.side,
    start: picked.start,
    end: picked.end,
    comment: entered.value.trim(),
    ...(quote.value ? { quote: picked.quote } : {}),
  })
  message.value = t(ok ? 'reviewLines.saved' : 'reviewLines.full')
  if (ok) {
    first.value = -1
    last.value = -1
    entered.value = ''
    quote.value = false
  }
}
const selectedRow = (at: number) =>
  Boolean(
    selection.value &&
    at >= Math.min(first.value, last.value) &&
    at <= Math.max(first.value, last.value),
  ) || undefined
const lineEnd = (at: number) => (at < rows.value.length - 1 ? '\n' : '')
const longQuote = computed(() => Boolean(selection.value && selection.value.quote.length > 1200))
const codeRole = computed(() => (props.space ? 'textbox' : 'region'))
const editableSelection = computed(() => (props.space ? true : undefined))
const emptyNote = computed(() => !entered.value.trim())
</script>

<template>
  <div class="review-patch">
    <p
      v-if="space"
      class="message"
    >
      {{ t('reviewLines.choose') }}
    </p>
    <!-- The bound role is a readonly textbox while the selection handlers are enabled. -->
    <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -->
    <pre
      ref="pre"
      class="code"
      tabindex="0"
      :role="codeRole"
      :aria-readonly="editableSelection"
      :aria-multiline="editableSelection"
      :aria-label="path"
      @mouseup="space && point($event)"
      @keydown="space && key($event)"
    ><template
      v-for="(row, at) in rows" :key="at"
    ><span class="code-line" :data-change="changeKind(row)" :data-lines="lineNumbers(row)" :data-patch-index="at" :data-picked="selectedRow(at)">{{ row.text }}</span>{{ lineEnd(at) }}</template></pre>
    <template v-if="selection">
      <p class="message">
        {{ t(`reviewLines.${selection.side}`) }} · {{ selection.start }}–{{ selection.end }}
      </p>
      <VTextInput
        v-model="entered"
        :label="t('reviewLines.remark')"
        :rows="2"
        :maxlength="1200"
      />
      <ToggleChip
        :pressed="quote"
        :disabled="longQuote"
        @toggle="quote = !quote"
        >{{ t('reviewLines.quote') }}</ToggleChip
      >
      <pre
        v-if="quote"
        class="code"
        >{{ selection.quote }}</pre>
      <VButton
        size="compact"
        :disabled="emptyNote"
        @click="add"
        >{{ t('reviewLines.add') }}</VButton
      >
    </template>
    <p
      v-if="message"
      class="message"
      role="status"
    >
      {{ message }}
    </p>
  </div>
</template>

<style scoped>
.review-patch {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
  min-width: 0;
}

.message {
  margin: 0;
}

.code {
  box-sizing: border-box;
  width: 100%;
  max-height: calc(20 * 1lh);
  padding: var(--space-2) 0;
  margin: 0;
  font: var(--font-code);
  background: var(--color-surface-recess);
  overflow: auto;
}

.code-line {
  display: inline-block;
  vertical-align: top;
  box-sizing: border-box;
  min-width: 100%;
  padding-inline-end: var(--space-2);

  &::before {
    content: attr(data-lines) / '';
    padding-inline: var(--space-2);
    margin-inline-end: var(--space-3);
    color: var(--color-text-muted);
    user-select: none;
  }

  &[data-change='added'] {
    font-weight: 600;
    background: var(--color-surface-active);
  }

  &[data-change='removed'] {
    background: var(--color-surface-muted);
  }

  &[data-change='meta'] {
    color: var(--color-text-muted);
  }
}

[data-picked] {
  text-decoration: underline;
}
</style>
