<script setup lang="ts">
/**
 * What can be done with a passage the reader selects: a small bar under the end of the selection.
 *
 * It serves the texts inside `within` marked with `data-text-place`, whose value says which text
 * it is; a selection across two of them, or in a field, raises nothing. The bar stands in the
 * top layer (`popover`), so no panel cuts it, and stays inside its host in the document, so a
 * dialog's focus stays in the dialog. It comes once the selection rests: under a finger it stands
 * below the words, where the system's own menu does not.
 *
 * Tab goes from the selected text to the bar, and Escape puts the bar away and leaves the text
 * selected and the card open. A press on the bar can drop the selection before it is heard, so
 * the passage is read as the bar comes up. Copy link is the bar's own action: `link` says what
 * is copied, and the bar says what came of it and goes.
 */
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useEventListener, useTimeoutFn } from '@vueuse/core'

import { useCopyNote } from '@/shared/lib/copyNote.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { placeOf } from '@/shared/lib/textPlace.ts'
import type { TextPlace } from '@/shared/lib/textPlace.ts'
import VButton from '@/shared/ui/VButton.vue'

/** A selected passage: which marked text holds it, its words and where it stands there. */
export interface SelectedText {
  key: string
  place: TextPlace
  /** The selection's first element, for a host that asks where in its text it is. */
  start: Element | null
  text: string
}

const props = defineProps<{
  within: HTMLElement | null
  /** The host's own action for a text, first in the bar; none where it can only be linked to. */
  action?: (key: string) => string
  link: (selected: SelectedText) => string
}>()
const emit = defineEmits<{ act: [selected: SelectedText] }>()
const { t } = useI18n()
const { clear, copy, note } = useCopyNote()

const bar = useTemplateRef<HTMLElement>('bar')
const selected = ref<SelectedText | null>(null)
const actionLabel = computed(() => (selected.value && props.action?.(selected.value.key)) ?? '')
const RESTS_MS = 200
const SAID_MS = 1200
const GAP = 8
let pressed = false

const inBar = (target: EventTarget | null) =>
  target instanceof Node && bar.value?.contains(target) === true

/**
 * The selection cut to its text. Three presses on a text's last paragraph select up to the
 * start of what stands after it, no word of which is selected; words of another text are.
 */
function withinText(root: HTMLElement, whole: Range): Range | null {
  if (root.contains(whole.endContainer)) return whole
  const past = whole.cloneRange()
  past.setStartAfter(root)
  if (past.toString().trim()) return null
  const range = whole.cloneRange()
  range.setEnd(root, root.childNodes.length)
  return range
}

function read(): { found: SelectedText; range: Range } | null {
  const selection = document.getSelection()
  if (!props.within || !selection?.rangeCount || selection.isCollapsed) return null
  const whole = selection.getRangeAt(0)
  const { startContainer } = whole
  const start = startContainer instanceof Element ? startContainer : startContainer.parentElement
  const root = start?.closest<HTMLElement>('[data-text-place]')
  if (!root || !props.within.contains(root)) return null
  const range = withinText(root, whole)
  const passage = range && placeOf(root, range)
  return passage && { range, found: { ...passage, key: root.dataset.textPlace ?? '', start } }
}

function hide() {
  selected.value = null
  clear()
  if (bar.value?.matches(':popover-open')) bar.value.hidePopover()
}

/**
 * Under the last line selected, or over the first where the window ends. It stays between the
 * sides of its host, so in a pane it covers nothing of the pane beside it, and of the window.
 */
function stand(range: Range) {
  const box = bar.value
  const rects = [...range.getClientRects()].filter((rect) => rect.width > 0)
  const last = rects.at(-1)
  if (!box || !last) return
  const { height, width } = box.getBoundingClientRect()
  const under = last.bottom + GAP
  const over = rects[0].top - GAP - height
  const top = under + height <= innerHeight - GAP ? under : Math.max(GAP, over)
  const host = props.within?.getBoundingClientRect()
  const first = Math.max(GAP, host?.left ?? 0)
  const furthest = Math.min(innerWidth - GAP, host?.right ?? innerWidth) - width
  const left = Math.max(first, Math.min(last.right - width / 2, furthest))
  box.style.translate = `${Math.round(left)}px ${Math.round(top)}px`
}

async function show() {
  const now = pressed ? null : read()
  if (!now) {
    if (!pressed && !inBar(document.activeElement)) hide()
    return
  }
  clear()
  selected.value = now.found
  await nextTick()
  if (!bar.value || !selected.value) return
  if (!bar.value.matches(':popover-open')) bar.value.showPopover()
  stand(now.range)
}

const { start: rest, stop } = useTimeoutFn(() => void show(), RESTS_MS, { immediate: false })
const { start: say } = useTimeoutFn(hide, SAID_MS, { immediate: false })
useEventListener(document, 'selectionchange', () => {
  if (!note.value) rest()
})
useEventListener(
  document,
  'pointerdown',
  (event: PointerEvent) => {
    pressed = true
    if (!inBar(event.target)) hide()
  },
  { capture: true, passive: true },
)
useEventListener(
  document,
  ['pointerup', 'pointercancel'],
  () => {
    pressed = false
    if (!note.value) rest()
  },
  { capture: true, passive: true },
)
// The bar stands by the words, and scrolled words leave it behind.
useEventListener(document, 'scroll', () => selected.value && hide(), {
  capture: true,
  passive: true,
})
useEventListener(
  document,
  'keydown',
  (event: KeyboardEvent) => {
    if (!selected.value) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      hide()
    } else if (event.key === 'Tab' && !event.shiftKey && !inBar(document.activeElement)) {
      event.preventDefault()
      placeFocus(bar.value?.querySelector('button'))
    }
  },
  { capture: true },
)
onBeforeUnmount(stop)

function act() {
  const now = selected.value
  hide()
  if (now) emit('act', now)
}
async function copyLink() {
  if (!selected.value) return
  await copy(props.link(selected.value), t('textPlace.copied'), t('textPlace.copyFailed'))
  say()
}
</script>

<template>
  <div
    ref="bar"
    class="selection-actions"
    popover="manual"
    role="toolbar"
    :aria-label="t('textPlace.selected')"
    @mousedown.prevent
  >
    <template v-if="selected">
      <span
        class="selection-note"
        role="status"
        :class="{ said: note }"
        >{{ note }}</span
      >
      <template v-if="!note">
        <VButton
          v-if="actionLabel"
          size="compact"
          variant="ghost"
          reach
          @click="act"
          >{{ actionLabel }}</VButton
        >
        <VButton
          size="compact"
          variant="ghost"
          reach
          @click="copyLink"
          >{{ t('textPlace.copyLink') }}</VButton
        >
      </template>
    </template>
  </div>
</template>

<style scoped>
.selection-actions {
  position: fixed;
  inset: 0 auto auto 0;
  gap: var(--space-1);
  align-items: center;
  max-width: calc(100vw - var(--space-4));
  padding: var(--space-1);
  margin: 0;
  border: 1px solid var(--color-rule-strong);
  color: var(--color-text);
  background: var(--color-surface);
  border-radius: var(--radius-control);
  box-shadow: 0 14px 34px var(--color-shadow);

  &:popover-open {
    display: flex;
  }
}

.selection-note.said {
  padding: var(--space-1) var(--space-2);
  font: var(--font-detail);
}
</style>
