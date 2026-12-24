<script setup lang="ts">
/**
 * The field a person writes free text in, drawn as one object: a toolbar, the
 * text, and a foot with what the host does with it. One border goes around all
 * three and the focus ring goes on that border. The form used to be assembled
 * from pieces each with its own frame and gap, and read as a set of parts with a
 * button left over at the end.
 *
 * Everything this text becomes is drawn by `RichText`, so the preview is the
 * same component the card will use — what it shows is what the card will show.
 * It lies over the text rather than replacing it: the text keeps the height, so
 * switching moves nothing, and the caret and the undo history are still there
 * when the reader comes back.
 *
 * The toolbar's mention button writes an `@`, and an `@` that starts a word is what
 * opens the list of what can be mentioned, whichever way it got there; choosing a
 * row writes its reference in place of the `@` and the query, and tells the host
 * which row it was. A `#` opens nothing: at a line's start it is a heading. The keys
 * belong to the field while the list is open: the arrows walk it, Enter or Tab takes
 * the active row and Escape closes it without closing the card around it.
 *
 * A picture pasted or dropped into the text is sent and named in it as Markdown
 * (`useEditorImages`), where a host above says which item keeps it.
 *
 * What can be mentioned, how to find it and what choosing it means is the host's to
 * say: the editor is a text control and knows nothing about planning. So is what
 * sending means: a host with an action of its own for this text puts it in the `actions` slot, the
 * foot's end (`MarkdownFoot`), and a host whose action stands elsewhere leaves the
 * foot out.
 */
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { FailureWords } from '@/shared/lib/failureWords.ts'
import { markdownEdit } from '@/shared/lib/markdownEdits.ts'
import type { MarkdownTool, TextEdit } from '@/shared/lib/markdownEdits.ts'
import { revealFrame } from '@/shared/lib/revealFrame.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { overLimit } from '@/shared/lib/textLimit.ts'
import { useFocusThroughWait } from '@/shared/lib/useFocusThroughWait.ts'
import { editorImagePositions } from '@/shared/ui/editorImagePositions.ts'
import MarkdownFoot from '@/shared/ui/MarkdownFoot.vue'
import MarkdownSuggestions from '@/shared/ui/MarkdownSuggestions.vue'
import MarkdownToolbar from '@/shared/ui/MarkdownToolbar.vue'
import RequiredMark from '@/shared/ui/RequiredMark.vue'
import RichText from '@/shared/ui/RichText.vue'
import { useTabIds } from '@/shared/ui/tabIds.ts'
import TabPanel from '@/shared/ui/TabPanel.vue'
import type { TextRun } from '@/shared/ui/textRuns.ts'
import { useEditorImages } from '@/shared/ui/useEditorImages.ts'
import { useEditorSuggestions } from '@/shared/ui/useEditorSuggestions.ts'
import VTextInput from '@/shared/ui/VTextInput.vue'

/** What a row stands for; the list is grouped by it, under the group's name. */
export type SuggestionKind = 'file' | 'session' | 'task'

export interface EditorSuggestion {
  detail: string
  key: string
  kind: SuggestionKind
  /** The row's short name, read first: a task's number, a file's name, a conversation's folder. */
  name: string
  /** What is written into the text when the row is chosen. */
  reference: string
  title: string
  /** A task's title as the runs it is drawn in (`titleRuns`); a row without them shows `title` as text. */
  runs?: readonly TextRun[]
}

const props = withDefaults(
  defineProps<{
    label: string
    modelValue: string
    disabled?: boolean
    /** Why the text was refused; shown in the foot and named by the field. */
    error?: FailureWords
    /** The section around the editor already names it; the name stays for a reader. */
    hideLabel?: boolean
    /**
     * Leaves the toolbar out, where the text has to be the next thing Tab reaches and each
     * of its buttons would stand in between. What the text means is unchanged: it is still
     * markdown, and Ctrl+B and Ctrl+I still work.
     */
    hideTools?: boolean
    /** The longest text the server takes, in code points; a longer one stays whole, refused. */
    maxlength?: number
    placeholder?: string
    /**
     * The host takes focus to this field with its error, and the field's
     * description says it there: an alert as well would say it twice.
     */
    quietError?: boolean
    /** It has to be filled: its label wears the star. */
    required?: boolean
    /** How many lines the field starts at; it grows with its text from there. */
    rows?: number
    suggest?: (query: string, signal: AbortSignal) => Promise<readonly EditorSuggestion[]>
  }>(),
  {
    disabled: false,
    error: '',
    hideLabel: false,
    hideTools: false,
    maxlength: undefined,
    placeholder: '',
    quietError: false,
    required: false,
    rows: 3,
    suggest: undefined,
  },
)
const emit = defineEmits<{
  'chose': [row: EditorSuggestion]
  'submit': []
  'update:modelValue': [value: string]
}>()
/**
 * The host binds this where one choice governs several fields — a question's
 * text answers are one answer being written, and two switches apart would let
 * them disagree — and to come back to writing once the text is sent.
 */
const preview = defineModel<boolean>('preview', { default: false })
const { t } = useI18n()

/** What may stand right before an `@` for it to start a word. */
const WORD_START = /(?:^|[\s([{])$/u
/** The star is drawn for the eye; the field's own name says it in a word. */
const heardLabel = computed(() =>
  props.required ? `${props.label}, ${t('editor.required')}` : props.label,
)
const inputId = useId()
const errorId = useId()
const listId = useId()
/** Write and Preview, the toolbar's tabs over the text and its preview; none without a toolbar. */
const viewIds = useTabIds()
const views = computed(() => (props.hideTools ? null : viewIds))

/**
 * The one place this file touches the control the text is typed in. Another
 * engine replaces this block and the `VTextInput` in the template; the toolbar,
 * the keys and the list go through it and read nothing else.
 */
const input = ref<InstanceType<typeof VTextInput> | null>(null)
const surface = ref<HTMLElement | null>(null)
const field = {
  element: () => input.value?.control() ?? null,
  text: () => input.value?.control()?.value ?? '',
  selection() {
    const control = input.value?.control()
    return { start: control?.selectionStart ?? 0, end: control?.selectionEnd ?? 0 }
  },
  takeFocus: () => placeFocus(input.value?.control()),
  /**
   * A text set from outside has its caret at the end, and plain focus scrolls the
   * field and everything around it to show that caret. So this focus moves nothing,
   * and a text longer than the field starts at its beginning, which is what the
   * reader was looking at; a shorter one keeps the caret, ready to be added to.
   */
  focusAtTop() {
    const control = input.value?.control()
    control?.focus({ preventScroll: true })
    if (!control || control.scrollHeight <= control.clientHeight) return
    control.setSelectionRange(0, 0)
    control.scrollTop = 0
  },
  /**
   * Replace a range as typing would, which is what keeps Ctrl+Z working: the
   * browser's undo history only records what its own editing did, so assigning
   * `value` or calling `setRangeText` leaves a toolbar action nothing can take
   * back. `execCommand` is deprecated and still the one door into that editing;
   * `setRangeText` stands in where the door is gone, with the text still right.
   * Either way the change arrives as an `input` event, the way typing does.
   */
  replace({ start, end, text, selection }: TextEdit, passive = false) {
    const control = input.value?.control()
    if (!control) return false
    positions.beforeEdit({ start, end })
    const active = document.activeElement === control
    if (!passive) placeFocus(control)
    control.setSelectionRange(start, end)
    // An upload finishing must not close a menu or take focus from another field.
    let typed = false
    if (!passive || active)
      typed = document.execCommand?.(text ? 'insertText' : 'delete', false, text) ?? false
    if (!typed) {
      control.setRangeText(text, start, end)
      control.dispatchEvent(new Event('input', { bubbles: true }))
    }
    control.setSelectionRange(...selection)
    return true
  },
}

const { active, choices, close, open, track, trigger } = useEditorSuggestions({
  suggest: () => props.suggest,
  read: () => (field.element() ? { caret: field.selection().start, text: field.text() } : null),
})
let insertingPicture = false
const positions = editorImagePositions({ ...field, write: (edit) => apply(edit, true) })
watch(() => props.modelValue, positions.changed, { flush: 'sync' })
const pictures = useEditorImages({
  disabled: () => props.disabled,
  reserve: positions.reserve,
})
const uploadProgress = computed(() => (pictures.pending.value ? pictures.status.value : ''))
const list = ref<InstanceType<typeof MarkdownSuggestions> | null>(null)
const anchor = computed(() => field.element())
const hasText = computed(() => props.modelValue.trim() !== '')
const long = computed(() =>
  props.maxlength !== undefined && overLimit(props.modelValue, props.maxlength)
    ? t('editor.tooLong', { limit: props.maxlength })
    : '',
)
const invalid = computed(() => Boolean(long.value || props.error))
/** That the text is too long, else the host's refusal, else why a picture was not attached. */
const message = computed(() => long.value || props.error || pictures.refusal.value)
const describedBy = computed(() => (message.value ? errorId : undefined))
const errorRole = computed(() => (props.quietError && !long.value ? undefined : 'alert'))
const activeId = computed(() =>
  open.value && choices.value.length ? `${listId}-${active.value}` : undefined,
)
const completion = computed(() =>
  props.suggest && open.value ? { controls: listId, activeDescendant: activeId.value } : undefined,
)
/** What the list holds, said once it arrives, since focus stays in the field. */
const announcement = computed(() =>
  open.value ? t('editor.found', choices.value.length) : pictures.status.value,
)

/** Absent rather than false: `inert="false"` on an element is still inert to a stylesheet. */
const inertMark = computed(() => (preview.value ? true : undefined))

watch(preview, (showing) => {
  if (showing) close()
})

/**
 * A control that is disabled loses its focus, so sending left the writer on the page,
 * refused or not, whether from the field or a button in the foot: it goes back to the field
 * (`useFocusThroughWait`).
 */
useFocusThroughWait(
  () => surface.value,
  () => props.disabled,
  () => field.takeFocus(),
)

function edited(value: string) {
  positions.changed(value)
  emit('update:modelValue', value)
  if (!insertingPicture) pictures.clear()
  track()
}

/** Make an edit whole or not at all: one that takes the text past its limit is not made. */
function apply(edit: TextEdit, passive = false) {
  const text = field.text()
  const next = text.slice(0, edit.start) + edit.text + text.slice(edit.end)
  const { maxlength: limit } = props
  if (limit !== undefined && next.length > text.length && overLimit(next, limit)) return false
  insertingPicture = passive
  try {
    return field.replace(edit, passive)
  } finally {
    insertingPicture = false
  }
}
function format(tool: MarkdownTool) {
  const { start, end } = field.selection()
  apply(markdownEdit(tool, field.text(), start, end))
}
/** Write an `@` after what is selected, as a word of its own; `edited` takes it from there. */
function mention() {
  const at = field.selection().end
  const text = WORD_START.test(field.text().slice(0, at)) ? '@' : ' @'
  const caret = at + text.length
  apply({ start: at, end: at, text, selection: [caret, caret] })
}

/**
 * Write the chosen reference in place of the `@` query, put the caret after it, and
 * tell the host which row it was.
 */
function choose(index: number) {
  const row = choices.value[index]
  const at = trigger.value
  if (!row || !at) return
  const text = `${row.reference} `
  const caret = at.start + text.length
  close()
  apply({ start: at.start, end: at.start + 1 + at.query.length, text, selection: [caret, caret] })
  emit('chose', row)
}

/** The toolbar's keys, by the key's place: `event.key` is «и» on a Russian layout. */
function shortcut(event: KeyboardEvent): MarkdownTool | null {
  if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey) return null
  if (event.code === 'KeyB') return 'bold'
  return event.code === 'KeyI' ? 'italic' : null
}

function sendFromEditor(event: KeyboardEvent) {
  event.preventDefault()
  if (pictures.pending.value || props.disabled) return
  close()
  emit('submit')
}

function keydown(event: KeyboardEvent) {
  if (event.isComposing) return
  if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
    sendFromEditor(event)
    return
  }
  const tool = shortcut(event)
  if (tool) {
    event.preventDefault()
    format(tool)
    return
  }
  if (!open.value) return
  const count = choices.value.length
  if (event.key === 'Escape') {
    // The list closes; the drawer or dialog the field stands in does not.
    event.preventDefault()
    event.stopPropagation()
    close()
  } else if (count && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
    event.preventDefault()
    active.value = (active.value + (event.key === 'ArrowDown' ? 1 : count - 1)) % count
    list.value?.revealRow(active.value)
  } else if (count && (event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey) {
    event.preventDefault()
    choose(active.value)
  }
}

defineExpose({
  /** Put the caret in the field, for a host that opens the editor on purpose. */
  takeFocus: () => field.takeFocus(),
  /**
   * The same for a host that opens it on a text the reader was just reading, with
   * the frame brought into view: all of it where it fits, and otherwise its start.
   * The second call is for a frame taller than the scroller, whose start the first
   * may just have sent away to show its end.
   */
  focusAtTop() {
    field.focusAtTop()
    revealFrame(surface.value)
  },
})
</script>

<template>
  <div class="markdown-editor">
    <!-- The field is named on itself, so this says it once to the eye and once to
         a pointer, and a reader does not hear it twice. -->
    <div
      v-if="!hideLabel"
      class="markdown-head"
    >
      <label
        class="markdown-label"
        aria-hidden="true"
        :for="inputId"
        >{{ label }}<RequiredMark v-if="required"
      /></label>
      <slot name="label-action" />
    </div>
    <div
      ref="surface"
      class="markdown-surface"
      :class="{ disabled, invalid }"
    >
      <MarkdownToolbar
        v-if="!hideTools"
        v-model:preview="preview"
        :disabled="disabled"
        :mentions="Boolean(suggest)"
        :views="viewIds"
        @format="format"
        @mention="mention"
      />
      <div class="markdown-body">
        <!-- A row is pressed without moving focus, so leaving this means leaving the field. -->
        <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -->
        <TabPanel
          class="markdown-input"
          value="write"
          :tabs="views"
          :inert="inertMark"
          @focusout="close"
          @paste="pictures.paste"
          @dragover="pictures.dragover"
          @drop="pictures.drop"
        >
          <VTextInput
            ref="input"
            :control-id="inputId"
            :label="heardLabel"
            :model-value="modelValue"
            :rows="rows"
            :placeholder="placeholder"
            :disabled="disabled"
            :invalid="invalid"
            :describedby="describedBy"
            :completion="completion"
            bare
            hide-label
            @update:model-value="edited"
            @beforeinput="positions.beforeInput"
            @keydown="keydown"
            @click="track"
            @keyup.left.right.home.end="track"
          />
        </TabPanel>
        <!-- A long text scrolls here, and a keyboard has to be able to scroll it. -->
        <!-- eslint-disable-next-line vuejs-accessibility/no-noninteractive-tabindex -->
        <TabPanel
          v-if="preview"
          class="markdown-preview"
          tabindex="0"
          value="preview"
          :tabs="views"
          :label="label"
        >
          <RichText
            v-if="hasText"
            :source="modelValue"
          />
        </TabPanel>
      </div>
      <MarkdownFoot
        v-if="$slots.actions || message || pictures.pending.value"
        :error="message"
        :progress="uploadProgress"
        :error-id="errorId"
        :error-role="errorRole"
      >
        <template
          v-if="$slots.actions"
          #actions
          ><slot name="actions"
        /></template>
      </MarkdownFoot>
    </div>
    <p
      class="visually-hidden"
      role="status"
    >
      {{ announcement }}
    </p>
    <MarkdownSuggestions
      v-if="open && !preview"
      :id="listId"
      ref="list"
      :active="active"
      :anchor="anchor"
      :choices="choices"
      :query="trigger?.query ?? ''"
      @choose="choose"
      @point="active = $event"
    />
  </div>
</template>

<style scoped>
.markdown-editor {
  display: grid;
  gap: var(--space-label-value);
  min-width: 0;
}

/* An action on the whole text stands at the end of its label's line, on that line's height, so
   it comes and goes without moving the field. */
.markdown-head {
  display: flex;
  gap: var(--space-3);
  justify-content: space-between;
  align-items: center;
}

.markdown-label {
  color: var(--color-text-muted);
  font: var(--font-name);
}

/* The one frame: the hairline and the radius a text field has, around all three
   rows. The text is on the fill a field has, and the rows above and below it a
   step toward the ground, where the fill of a button still shows; that step is
   what parts them, with no rule. Focus in the text turns the hairline itself the focus
   colour, for a press as for Tab, as any field's edge does (`VTextInput`); no ring stands
   around it. It answers the text alone, because a button in a row has a ring of its own
   and two at once say focus is in two places. */
.markdown-surface {
  display: grid;
  min-width: 0;
  border: 1px solid var(--color-rule-field);
  background: var(--color-surface-sheet);
  overflow: clip;
  border-radius: var(--radius-control);

  &:hover:not(.disabled) {
    border-color: var(--color-action-primary);
  }

  &:has(.markdown-body:focus-within) {
    border-color: var(--color-focus-ring);
  }

  /* Refused text doubles the frame's edge inside it, as a refused field does (`VTextInput`). */
  &.invalid {
    outline: 1px solid var(--color-text-muted);
    outline-offset: -2px;

    &:not(:has(.markdown-body:focus-within)) {
      border-color: var(--color-text-muted);
    }
  }

  &.disabled {
    border-color: var(--color-rule);

    .markdown-body {
      background: var(--color-control-disabled-surface);
    }
  }
}

.markdown-body {
  position: relative;
  min-width: 0;
  background: var(--color-field-surface);
}

.markdown-input[inert] {
  visibility: hidden;
}

/* Over the text, which keeps the height whatever this one would have been. */
.markdown-preview {
  position: absolute;
  inset: 0;
  padding: var(--space-2) var(--space-3);
  font: var(--font-reading);
  overflow-y: auto;

  /* The frame's edge is what answers focus here too. */
  &:focus-visible {
    outline: 0;
  }
}
</style>
