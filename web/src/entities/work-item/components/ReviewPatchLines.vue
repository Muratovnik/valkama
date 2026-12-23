<script setup lang="ts">
/**
 * The immutable patch, with old and new coordinates. In Review, mouse and arrow keys
 * also select source lines. Each data-change row carries its revision coordinates in data-lines.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { lineRange, patchLines, pickedLines } from '@/entities/work-item/utils/reviewLines.ts'
import type { PatchPlace } from '@/entities/work-item/utils/reviewLines.ts'
import { addNote, noteKey, REMARK_LIMIT } from '@/entities/work-item/utils/reviewNotes.ts'

import { overLimit } from '@/shared/lib/textLimit.ts'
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
  place?: PatchPlace
  space?: string
}>()
const emit = defineEmits<{ leave: [path: string, place: PatchPlace] }>()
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
const identity = () =>
  JSON.stringify([props.space, props.itemId, props.project, props.commit, props.base, props.path])
function savedPlace() {
  const place = props.place
  if (!props.space || !place || place.target !== identity()) return undefined
  const lines = pickedLines(rows.value, place.first, place.last)
  return lines?.side === place.range?.side &&
    lines?.start === place.range?.start &&
    lines?.end === place.range?.end
    ? place
    : undefined
}
const saved = savedPlace()
const first = ref(saved?.first ?? -1)
const last = ref(saved?.last ?? -1)
const entered = ref(saved?.entered ?? '')
const quote = ref(saved?.quote ?? false)
onMounted(() => {
  if (pre.value && props.place) pre.value.scrollTop = props.place.top
})
onBeforeUnmount(() => {
  emit('leave', props.path, {
    target: identity(),
    range: selection.value && {
      side: selection.value.side,
      start: selection.value.start,
      end: selection.value.end,
    },
    top: pre.value?.scrollTop ?? 0,
    first: first.value,
    last: last.value,
    entered: entered.value,
    quote: quote.value,
  })
})
const message = ref('')
watch(identity, () => {
  first.value = -1
  last.value = -1
  entered.value = ''
  quote.value = false
  message.value = ''
})
const selection = computed(() =>
  !props.space || first.value < 0 ? null : pickedLines(rows.value, first.value, last.value),
)
function indexOf(node: Node | null) {
  const element = node instanceof Element ? node : node?.parentElement
  const row = element?.closest<HTMLElement>('[data-patch-index]')
  return row && pre.value?.contains(row) ? Number(row.dataset.patchIndex) : -1
}
function pick(start: number, end: number) {
  const chosen = lineRange(rows.value, start, end)
  if (typeof chosen === 'string') {
    message.value = t(`reviewLines.${chosen}`)
    return
  }
  if (entered.value) {
    message.value = t('reviewLines.draftLocked')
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
  if (!props.space || !picked || unsendable.value) return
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
function sign(row: (typeof rows.value)[number]) {
  if (row.old !== undefined && row.new !== undefined) return {}
  return {
    'role': 'img',
    'aria-label': row.new === undefined ? t('commits.removed') : t('commits.added'),
  }
}
const source = (row: (typeof rows.value)[number]) => (row.hunk ? row.text.slice(1) : row.text)
const longQuote = computed(() =>
  Boolean(selection.value && overLimit(selection.value.quote, REMARK_LIMIT)),
)
const codeRole = computed(() => (props.space ? 'textbox' : 'region'))
const editableSelection = computed(() => (props.space ? true : undefined))
const unsendable = computed(() => !entered.value.trim() || overLimit(entered.value, REMARK_LIMIT))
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
    ><span
      class="code-line"
      :data-change="changeKind(row)"
      :data-lines="lineNumbers(row)"
      :data-patch-index="at"
      :data-picked="selectedRow(at)"
    ><span v-if="row.hunk" v-bind="sign(row)" class="sign">{{ row.text[0] }}</span><span
      class="source"
    >{{ source(row) }}</span></span>{{ lineEnd(at) }}</template></pre>
    <div
      v-if="selection"
      class="note"
    >
      <p class="message">
        {{ t(`reviewLines.${selection.side}`) }} · {{ selection.start }}–{{ selection.end }}
      </p>
      <VTextInput
        v-model="entered"
        :label="t('reviewLines.remark')"
        :rows="2"
        :maxlength="REMARK_LIMIT"
      />
      <ToggleChip
        :pressed="quote"
        :disabled="longQuote"
        @toggle="quote = !quote"
        >{{ t('reviewLines.quote') }}</ToggleChip
      >
      <pre
        v-if="quote"
        class="code quote"
        >{{ selection.quote }}</pre>
      <VButton
        size="compact"
        :disabled="unsendable"
        @click="add"
        >{{ t('reviewLines.add') }}</VButton
      >
    </div>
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
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--space-2);
  align-items: flex-start;
  min-width: 0;
  min-height: 0;
}

.message {
  margin: 0;
  font: var(--font-detail);
}

.note {
  position: relative;
  display: grid;
  flex: none;
  gap: var(--space-2);
  justify-items: start;
  box-sizing: border-box;
  width: 100%;
  max-height: 55%;
  padding: var(--space-2);
  overflow: auto;
}

.code {
  position: relative;
  flex: 1 1 auto;
  box-sizing: border-box;
  width: 100%;
  min-height: 0;
  padding: var(--space-2) 0;
  margin: 0;
  font: var(--font-code);
  background: var(--color-surface-recess);
  overflow: auto;
  border-radius: var(--radius-control);
  scrollbar-gutter: stable;
}

.quote {
  min-width: 0;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.code-line {
  display: inline-grid;
  grid-template-columns: max-content 2ch minmax(0, 1fr);
  vertical-align: top;
  box-sizing: border-box;
  width: 100%;
  padding-inline-end: var(--space-2);

  &::before {
    content: attr(data-lines) / '';
    padding-inline: var(--space-2);
    color: var(--color-text-muted);
    user-select: none;
  }

  &[data-change='added'] {
    background: color-mix(in srgb, var(--color-diff-added) 17%, var(--color-surface-recess));

    & .sign {
      color: var(--color-diff-added);
    }
  }

  &[data-change='removed'] {
    background: color-mix(in srgb, var(--color-diff-removed) 13%, var(--color-surface-recess));

    & .sign {
      color: var(--color-diff-removed);
    }
  }

  &[data-change='meta'] {
    color: var(--color-text-muted);
  }
}

.sign {
  grid-column: 2;
  font-weight: 600;
}

.source {
  grid-column: 3;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

[data-picked] {
  text-decoration: underline;
}
</style>
