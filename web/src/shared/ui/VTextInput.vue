<script setup lang="ts">
/**
 * The product's text control: one line, or several when `rows` is set.
 *
 * A single component owns both because they are one control with one fill, one
 * hairline and one radius; splitting them is how the app ended up with three
 * different inputs in three dialogs. Dates keep the platform picker: a native
 * `date` control is already localized, keyboard-complete and screen-reader
 * complete, and the shared part worth owning is the field around it.
 *
 * A textarea can also offer completions as it is typed in (`MarkdownEditor`):
 * `completion` names the list it controls and the row that is active, and the
 * keys and the caret are the host's, through `keydown` and `control()`. It
 * stays a multi-line text box rather than becoming a combobox, which has no
 * multi-line form and would have a screen reader announce something else; a
 * text box may carry `aria-autocomplete` and an active descendant. The list
 * itself belongs to the host.
 *
 * A single-line field with `completion` is a combobox, which is what a one-line
 * text box that drives a list popup is (the Work filter): it says whether the
 * list is open (`expanded`), and its keys reach the host the same way.
 *
 * The value is always emitted as a string. A caller that needs a number
 * converts it, because a control that guesses its own type is how a numeric
 * field ends up holding `NaN` the moment the box is cleared.
 *
 * A one-line field whose room changes with the row it rides — the Work bar's
 * filter is 81px of text on a phone — may name a `shortPlaceholder`. The field
 * measures its whole placeholder against its own text box and shows the short
 * one where the whole one would be cut: half a hint says less than a short one.
 *
 * A text over `maxlength` stays whole in the field, which says how far to shorten it. The
 * browser's own attribute cut it unseen, and counted UTF-16 units where the server counts
 * characters (`textLimit.ts`). One line is measured without the spaces at its ends, which
 * the server takes off first. The host holds its send by the same rule.
 *
 * One line that can be long, as a title is, is shown whole (`wraps`): the field grows over the rows
 * it needs, and stays one line of text. Enter sends the form as from any one-line field, and line
 * breaks in what is pasted become spaces. In a box one row tall a long title opened for renaming
 * showed its end alone.
 *
 * A host's `detail` is the field's hint (`v-tooltip.detail`), and it stands on the control
 * itself, where focus and the pointer are: written on the component, it landed on the frame
 * around the control, which focus never reaches, so Tab into the field showed nothing.
 */
import { computed, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useResizeObserver } from '@vueuse/core'

import { overLimit } from '@/shared/lib/textLimit.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VField from '@/shared/ui/VField.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = withDefaults(
  defineProps<{
    label: string
    modelValue: string | number
    autocomplete?: 'off'
    /**
     * The text area alone, for a host that draws the frame around it: no fill,
     * hairline, radius or focus ring of its own.
     */
    bare?: boolean
    /** A field that offers a list of completions; see the note above. */
    completion?: { controls: string; activeDescendant?: string; expanded?: boolean }
    /** The control's id, for a label the host draws apart from it. */
    controlId?: string
    /** The id of a message the host draws apart from the field; see `invalid`. */
    describedby?: string
    /** What the field's hint says that the screen does not; see the note above. */
    detail?: string
    disabled?: boolean
    /** Why the value was refused; shown under the control and named by it. */
    error?: string
    /**
     * Only for the first field of a dialog the operator opened on purpose,
     * which is the case the accessibility rule against autofocus excludes.
     */
    focusOnOpen?: boolean
    /** Every hint and error the field can come to say, whose room it holds (`VField`). */
    heldWords?: { errors?: readonly string[]; hints?: readonly string[] }
    /** The label reaches assistive technology only; see `VField`. */
    hideLabel?: boolean
    hint?: string
    /** The keyboard a phone opens: digits alone, or digits with the separator of a fraction. */
    inputmode?: 'decimal' | 'numeric'
    /** Refused, with the reason drawn by the host rather than under the control. */
    invalid?: boolean
    list?: string
    max?: string
    /** The longest text the server takes, in code points; see the note above. */
    maxlength?: number
    min?: string
    placeholder?: string
    /**
     * Any positive value selects a textarea, and is how many lines it starts at.
     * It grows with its text to `--size-text-area-max-height`, then scrolls inside.
     */
    rows?: number
    /** A search inside an already named group, with the icon in the clear button's place. */
    searchIcon?: boolean
    /** A one-line field's placeholder where the whole one would be cut; see above. */
    shortPlaceholder?: string
    /** `compact` rides a toolbar of compact controls, as `SegmentedControl` does. */
    size?: 'default' | 'compact'
    spellcheck?: boolean
    type?: 'text' | 'search' | 'number' | 'date' | 'datetime-local'
    /** One line of text over as many rows as it needs; see the note above. */
    wraps?: boolean
  }>(),
  {
    hint: '',
    error: '',
    heldWords: undefined,
    placeholder: '',
    shortPlaceholder: '',
    type: 'text',
    rows: 0,
    searchIcon: false,
    inputmode: undefined,
    min: undefined,
    max: undefined,
    maxlength: undefined,
    list: undefined,
    autocomplete: undefined,
    spellcheck: undefined,
    disabled: false,
    focusOnOpen: false,
    completion: undefined,
    hideLabel: false,
    size: 'default',
    bare: false,
    controlId: undefined,
    detail: undefined,
    describedby: undefined,
    invalid: false,
    wraps: false,
  },
)

const emit = defineEmits<{
  'keydown': [event: KeyboardEvent]
  'update:modelValue': [value: string]
}>()
const { t } = useI18n()
const element = ref<HTMLInputElement | HTMLTextAreaElement | null>(null)
const groupedSearch = computed(() => props.type === 'search' && props.hideLabel && props.searchIcon)
/** Over the limit, by the measure the server takes of such a field; see the note above. */
const long = computed(() => {
  const text = String(props.modelValue)
  const { maxlength: limit, rows } = props
  return limit !== undefined && overLimit(rows ? text : text.trim(), limit)
})
/** Why the text cannot be sent: it is too long, or what the host says of it. */
const refusal = computed(() =>
  long.value ? t('editor.tooLong', { limit: props.maxlength }) : props.error,
)
/** Absent rather than false, because `aria-invalid="false"` is a claim and not a default. */
const invalidMark = computed(() => (refusal.value || props.invalid ? 'true' : undefined))

/** A one-line field driving a list is a combobox; without a list it is a text box. */
const combobox = computed(() =>
  props.completion
    ? {
        'role': 'combobox',
        'aria-autocomplete': 'list' as const,
        'aria-controls': props.completion.controls,
        'aria-activedescendant': props.completion.activeDescendant,
        'aria-expanded': props.completion.expanded ?? false,
      }
    : {},
)

/**
 * Whether the whole placeholder is wider than the text box it sits in. The
 * whole placeholder is drawn out of sight in the control's font and measured;
 * where nothing can be measured it fits, and the whole one shows.
 *
 * Its boxes are read when an observer says they changed, which covers other
 * words, another language and the product's fonts arriving, and comes after a
 * layout the browser did anyway. Read on a schedule of its own — once the fonts
 * were ready, a promise that had already settled when the field mounted — the
 * reading landed right after a thousand new list rows and laid them all out.
 */
const ghost = useTemplateRef<HTMLElement>('ghost')
const cut = ref(false)
function measure() {
  const control = element.value
  if (!props.shortPlaceholder || !control || !ghost.value) {
    cut.value = false
    return
  }
  const style = getComputedStyle(control)
  const inset =
    (Number.parseFloat(style.paddingInlineStart) || 0) +
    (Number.parseFloat(style.paddingInlineEnd) || 0)
  cut.value = ghost.value.offsetWidth > control.clientWidth - inset
}
useResizeObserver([element, ghost], measure)
const shownPlaceholder = computed(() =>
  cut.value && props.shortPlaceholder ? props.shortPlaceholder : props.placeholder,
)

/** The frame's error and hint, then a message the host draws apart from the field. */
const described = (field: string | undefined) =>
  [field, props.describedby].filter(Boolean).join(' ') || undefined

function edited(event: Event) {
  const field = event.target as HTMLInputElement | HTMLTextAreaElement
  if (props.wraps && /[\r\n]/u.test(field.value)) {
    // The caret stays after what was pasted.
    const after = field.value.length - (field.selectionEnd ?? 0)
    field.value = field.value.replaceAll(/\s*[\r\n]+\s*/gu, ' ')
    const caret = Math.max(0, field.value.length - after)
    field.setSelectionRange(caret, caret)
  }
  emit('update:modelValue', field.value)
}

/** Enter in one line of text sends its form by the form's own button, as the platform does. */
function typed(event: KeyboardEvent) {
  emit('keydown', event)
  if (!props.wraps || event.key !== 'Enter' || event.isComposing || event.defaultPrevented) return
  event.preventDefault()
  element.value?.form?.querySelector<HTMLButtonElement>('button[type="submit"]')?.click()
}

defineExpose({
  /** The native control, for a host that reads or places the caret. */
  control: () => element.value,
})
</script>

<template>
  <!-- The frame's label names the control by its id, which the frame hands down. -->
  <!-- eslint-disable vuejs-accessibility/no-autofocus -->
  <VField
    v-slot="{ controlId: fieldControlId, describedBy }"
    :control-id="controlId"
    :label="label"
    :hint="hint"
    :error="refusal"
    :held-words="heldWords"
    :hide-label="hideLabel"
  >
    <textarea
      v-if="rows || wraps"
      :id="fieldControlId"
      ref="element"
      v-tooltip.detail="detail"
      class="control"
      :class="{ bare, wraps }"
      :style="{ '--text-area-rows': rows || 1 }"
      :aria-autocomplete="completion && 'list'"
      :aria-controls="completion?.controls"
      :aria-activedescendant="completion?.activeDescendant"
      :rows="rows || 1"
      :value="String(modelValue)"
      :placeholder="placeholder"
      :disabled="disabled"
      :autofocus="focusOnOpen"
      :aria-label="label"
      :aria-invalid="invalidMark"
      :aria-describedby="described(describedBy)"
      @input="edited"
      @keydown="typed"
    />
    <input
      v-else
      :id="fieldControlId"
      ref="element"
      v-tooltip.detail="detail"
      class="control"
      :class="[`size-${size}`, { 'one-line': completion, 'group-search': groupedSearch }]"
      :type="type"
      :value="String(modelValue)"
      :placeholder="shownPlaceholder"
      :inputmode="inputmode"
      :min="min"
      :max="max"
      :list="list"
      :autocomplete="autocomplete"
      :spellcheck="spellcheck"
      :disabled="disabled"
      :autofocus="focusOnOpen"
      :aria-label="label"
      :aria-invalid="invalidMark"
      :aria-describedby="described(describedBy)"
      v-bind="combobox"
      @input="edited"
      @keydown="emit('keydown', $event)"
    />
    <VIcon
      v-if="groupedSearch && !rows && !modelValue"
      class="search-icon"
      name="search"
      aria-hidden="true"
    />
    <span
      v-if="shortPlaceholder && !rows"
      class="placeholder-room"
      aria-hidden="true"
      ><span
        ref="ghost"
        class="placeholder-ghost"
        >{{ placeholder }}</span
      ></span
    >
  </VField>
</template>

<style scoped>
.control {
  width: 100%;
  min-width: 0;
  padding: var(--space-2) var(--space-text-input-inline);
  border: 1px solid var(--color-rule-field);
  color: var(--color-text);
  font: var(--font-name);
  background: var(--color-field-surface);
  border-radius: var(--radius-control);

  /* A field says it holds focus with its own edge, for a press as for Tab, since a
     press into a field is where typing starts: the base ring around it read as a second
     frame standing off the first. The focus colour holds 3:1 on every ground a field
     stands on (`designTokens.test.ts`). */
  &:focus-visible {
    border-color: var(--color-focus-ring);
    outline: 0;
  }

  &:not(textarea) {
    block-size: var(--size-control-height);
  }

  /* The floor too: the base rule's control height outranks a height, so a compact
     field stood 4px taller than the compact controls beside it. */
  &.size-compact {
    block-size: var(--size-control-height);
    min-block-size: var(--size-control-height);
  }

  /* A refused value doubles the field's edge, inside it so nothing moves, and keeps it
     while the field has focus. It is the width that says so, which a forced palette keeps
     when it paints every edge one colour; the red stays with the message under the field,
     the one place a state's colour is said (`FieldError`). A bare text area has no edge:
     the frame its host draws doubles its own. */
  &[aria-invalid='true']:not(.bare) {
    border-color: var(--color-text-muted);
    outline: 1px solid var(--color-text-muted);
    outline-offset: -2px;

    /* Focus still turns the outer edge, as on any field. */
    &:focus-visible {
      border-color: var(--color-focus-ring);
    }
  }
}

.group-search,
.search-icon {
  grid-area: 1 / 1;
}

.group-search:focus-visible {
  outline: var(--size-focus-ring) solid var(--color-focus-ring);
  outline-offset: calc(-1 * var(--size-focus-ring));
}

.search-icon {
  place-self: center end;
  margin-inline-end: var(--space-text-input-inline);
  color: var(--color-text-muted);
  pointer-events: none;
}

textarea.control {
  /* How tall a note starts is the form's business, and `rows` is how it says so.
     Fitting the box to its content makes the browser ignore that attribute, so
     the floor is written out here: a floor of two lines stood under every field,
     and a comment asking for four was given two. The attribute stays for a
     browser that cannot fit a box, where it does what it always did. */
  --text-area-rows: 2;

  min-height: calc(var(--text-area-rows) * 1lh + var(--space-4) + 2px);
  max-height: var(--size-text-area-max-height);
  field-sizing: content;
  font: var(--font-reading);
  resize: none;
}

/* A line that wraps stands as the one-line field does until it needs a second row. */
textarea.control.wraps {
  min-height: var(--size-control-height);
  font: var(--font-name);
}

/* Inside a frame the host draws: that frame is the one edge, and it answers focus. */
textarea.control.bare {
  min-height: calc(var(--text-area-rows) * 1lh + var(--space-4));
  border: 0;
  background: transparent;
  border-radius: 0;
}

/* The whole placeholder, drawn to be measured: no room, no pointer, nothing
   for a reader, and nothing that can widen what holds the field. */
.placeholder-room {
  position: absolute;
  inline-size: 0;
  block-size: 0;
  overflow: hidden;
  pointer-events: none;
  visibility: hidden;
}

/* A box of its own: an observer reports nothing of an inline box. */
.placeholder-ghost {
  display: inline-block;
  font: var(--font-name);
  white-space: nowrap;
}

.control:hover:not(:disabled, :focus-visible) {
  border-color: var(--color-action-primary);
}

.control:disabled {
  color: var(--color-text-disabled);
  background: var(--color-control-disabled-surface);
  border-color: var(--color-rule);
  cursor: not-allowed;

  &.bare {
    background: transparent;
  }
}
</style>
