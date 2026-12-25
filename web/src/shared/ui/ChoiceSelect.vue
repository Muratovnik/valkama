<script setup lang="ts" generic="Option extends ChoiceOption">
/**
 * A host may draw the chosen value its own way through the `value` slot — a state with its
 * dot — and each option through the `option` slot: a host that draws its values with more
 * than words, a priority's glyph or a state's dot, draws both, so a list and its button say
 * a value one way. What a value means stays the option's note under it in the list.
 * A host's drawing keeps the one-line rule the default title has, and its box says the value's
 * words whole while it is cut: the trigger's box the chosen value's, as each row its option's.
 *
 * Options that name a `group` stand under it as a heading, which the arrows and Tab pass by.
 *
 * A choice that cannot be made now is refused by this component rather than taken out of reach:
 * the button of a `disabled` choice and an option marked `disabled` are `aria-disabled`, so Tab
 * and the arrows still stop on them and their hints show — a bare button's value, an option's
 * reason — while a press, a key or a typed letter changes nothing and opens nothing. Disabled in
 * Reka, the button took no focus and the arrows passed the option by, so the keyboard never read
 * either hint.
 */
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import type { FunctionalComponent } from 'vue'

import {
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectItemIndicator,
  SelectItemText,
  SelectLabel,
  SelectPortal,
  SelectRoot,
  SelectTrigger,
  SelectValue,
  SelectViewport,
} from 'reka-ui'
import type { SelectItemSelectEvent } from 'reka-ui'

import { placeFocus, showPressed } from '@/shared/lib/scriptedFocus.ts'
import { useArrival } from '@/shared/ui/arrival.ts'
import {
  choiceRuns,
  choicesMatching,
  choiceValueCodec,
  decodeChoiceValue,
  encodeChoiceValue,
  keepMovedFocus,
} from '@/shared/ui/choiceControls'
import type { ChoiceOption } from '@/shared/ui/choiceControls'
import ControlIcon from '@/shared/ui/ControlIcon.vue'
import { leaveByTab } from '@/shared/ui/leaveByTab.ts'
import { dismissOnSuspension } from '@/shared/ui/overlayScope.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = withDefaults(
  defineProps<{
    label: string
    modelValue: string
    options: readonly Option[]
    /**
     * The chevron alone, for a host whose line has no room for the value's words: they stay
     * the value assistive technology reads, and the button's hint names them.
     */
    bare?: boolean
    /** The id of the message that says why the choice was refused. */
    describedby?: string
    disabled?: boolean
    emptyLabel?: string
    invalid?: boolean
    /** Reached by its host's keys rather than by Tab: the button is out of the Tab order. */
    keyed?: boolean
    placeholder?: string
    searchable?: boolean
    searchLabel?: string
    /**
     * `compact` rides a toolbar of compact controls, as `SegmentedControl` does;
     * `heading` rides a table's heading row, in the heading's font, and answers a finger
     * past what it draws, as the row keeps its height.
     */
    size?: 'default' | 'compact' | 'heading' | 'fact'
  }>(),
  {
    size: 'default',
    bare: false,
    searchable: false,
    placeholder: '',
    searchLabel: 'Search',
    emptyLabel: 'No matches',
    disabled: false,
    describedby: undefined,
    invalid: false,
  },
)

const emit = defineEmits<{ 'update:modelValue': [value: string] }>()
/** Absent rather than false, because `aria-invalid="false"` is a claim and not a default. */
const invalidMark = computed(() => (props.invalid ? 'true' : undefined))
/** A heading's trigger keeps to its neighbours' size, chevron included. */
const inHeading = computed(() => props.size === 'heading')
const chevronSize = computed(() => (inHeading.value || props.size === 'fact' ? 14 : 18))
const open = ref(false)
const arrival = useArrival(() => open.value, 'side')
const query = ref('')
const searchInput = useTemplateRef<InstanceType<typeof VTextInput>>('searchInput')
const trigger = useTemplateRef<InstanceType<typeof SelectTrigger>>('trigger')
const codec = computed(() => choiceValueCodec(props.options))
const selected = computed(() => props.options.find((option) => option.value === props.modelValue))
// Null rather than undefined when no option is chosen. Reka decides once, at
// mount, whether it follows the model or keeps its own: mounted on undefined it
// keeps its own for life, so a parent that answered a choice by staying unset
// (a state move the server refused) left the item selected inside the list, and
// choosing it again changed nothing and sent nothing.
const internalValue = computed(() => encodeChoiceValue(codec.value, props.modelValue) ?? null)
const filtered = computed(() => choicesMatching(props.options, query.value))
/** Options under no heading stand in the list itself, with no group around them to announce. */
const BareRun: FunctionalComponent = (_props, { slots }) => slots.default?.()
const runs = computed(() =>
  choiceRuns(filtered.value).map((run) => ({ ...run, box: run.group ? SelectGroup : BareRun })),
)
/** What a bare button's hint says: the words it does not show. */
const bareName = computed(() => (props.bare ? selected.value?.label || props.placeholder : ''))
/** Out of the Tab order where the host's keys reach the button. */
const triggerTab = computed(() => (props.keyed ? -1 : undefined))

/** Absent rather than false where the choice can be made: `aria-disabled` is a claim. */
const refusedMark = (refused: boolean | undefined) => (refused ? 'true' : undefined)
/** Whether the option with this value cannot be chosen now. */
const refuses = (value: string) =>
  props.options.find((option) => option.value === value)?.disabled === true

function updateValue(value: unknown) {
  if (typeof value !== 'string' || props.disabled) return
  const decoded = decodeChoiceValue(codec.value, value)
  if (decoded === null || decoded === props.modelValue || refuses(decoded)) return
  // The list goes with the choice, and a window the choice opens reads what to go back to while
  // the list still holds the focus: on closing it, focus fell to the whole card.
  placeFocus(control())
  emit('update:modelValue', decoded)
}

/** A press or a key on an option that cannot be chosen now leaves the list as it is. */
function selectOption(option: Option, event: SelectItemSelectEvent<unknown>) {
  if (option.disabled) event.preventDefault()
  // The host may focus a new button as the menu closes. Enter chose this option
  // and must not also press the button that now has focus.
  const key = event.detail.originalEvent
  if (key instanceof KeyboardEvent && key.key === 'Enter') key.preventDefault()
}

function optionToken(value: string): string {
  const token = encodeChoiceValue(codec.value, value)
  if (token === null) throw new Error('choice option is outside the current codec')
  return token
}

let focusSearchOnOpen = false

function focusSearch() {
  if (!focusSearchOnOpen || !searchInput.value) return
  focusSearchOnOpen = false
  placeFocus(searchInput.value.control())
}

function searchKey(event: KeyboardEvent) {
  if (!event.isComposing && !event.ctrlKey && !event.metaKey && !event.altKey) {
    // Reka walks the options. Keep its typeahead out of the text field.
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') return
    if (event.key === 'Escape') {
      event.preventDefault()
      updateOpen(false)
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      const only = filtered.value.length === 1 && filtered.value[0]
      if (only && !only.disabled) {
        updateValue(optionToken(only.value))
        updateOpen(false)
      }
    }
  }
  event.stopPropagation()
}

/** Reka holds Tab in its list; a list with a search field lets it go on from the trigger. */
function leaveSearch(event: KeyboardEvent) {
  if (!props.searchable) return
  if (leaveByTab(event, control(), () => updateOpen(false))) event.stopPropagation()
}

function updateOpen(value: boolean) {
  if (value && props.disabled) return
  open.value = value
  focusSearchOnOpen = value && props.searchable
  if (!value) {
    query.value = ''
    return
  }
  // The list focuses its selected option after placement. An empty list has no option to focus.
  if (focusSearchOnOpen && !filtered.value.length) void nextTick(focusSearch)
}

dismissOnSuspension(
  () => open.value,
  () => updateOpen(false),
)

const control = () => trigger.value?.$el as HTMLElement | undefined

defineExpose({
  control,
  focusTrigger: () => placeFocus(control()),
  show: () => updateOpen(true),
})
</script>

<template>
  <div
    class="choice-select"
    :class="[`size-${size}`, { bare }]"
  >
    <SelectRoot
      :model-value="internalValue"
      :open="open"
      @update:model-value="updateValue"
      @update:open="updateOpen"
    >
      <SelectTrigger
        ref="trigger"
        v-tooltip.name="bareName"
        class="choice-trigger"
        :class="{ 'has-icon': selected?.icon, 'reach reach-box': inHeading }"
        :aria-label="label"
        :aria-invalid="invalidMark"
        :aria-describedby="describedby"
        :aria-disabled="refusedMark(disabled)"
        :tabindex="triggerTab"
        @keydown.down.up.enter.space="showPressed"
      >
        <ControlIcon
          v-if="selected?.icon"
          class="choice-icon"
          :name="selected.icon"
          :size="18"
        />
        <span
          v-tooltip.clipped="$slots.value && selected?.label"
          class="choice-value"
          :class="{ 'visually-hidden': bare }"
        >
          <SelectValue
            class="choice-value-content"
            :placeholder="placeholder"
          >
            <slot
              name="value"
              :selected="selected"
            >
              <strong
                v-tooltip.detail="{ text: selected?.title, words: selected?.label }"
                class="choice-title one-line"
                :class="{ placeholder: !selected }"
                >{{ selected?.label || placeholder }}</strong
              >
              <small
                v-if="selected?.description"
                v-tooltip.clipped="selected.description"
                class="choice-note one-line"
                >{{ selected.description }}</small
              >
            </slot>
          </SelectValue>
        </span>
        <ControlIcon
          class="choice-chevron"
          name="chevron"
          :size="chevronSize"
        />
      </SelectTrigger>

      <SelectPortal>
        <SelectContent
          class="choice-popup"
          position="popper"
          sticky="always"
          :data-arrive="arrival"
          :side-offset="5"
          :collision-padding="12"
          :avoid-collisions="true"
          :hide-when-detached="true"
          :body-lock="false"
          @close-auto-focus="keepMovedFocus"
          @focusin="focusSearch"
          @keydown.capture="leaveSearch"
        >
          <VTextInput
            v-if="searchable"
            ref="searchInput"
            v-model="query"
            class="choice-search"
            type="search"
            autocomplete="off"
            size="compact"
            :label="searchLabel"
            hide-label
            search-icon
            @keydown="searchKey"
          />
          <SelectViewport class="choice-viewport">
            <component
              :is="run.box"
              v-for="(run, place) in runs"
              :key="run.group ?? place"
            >
              <SelectLabel
                v-if="run.group"
                class="choice-group-name"
                >{{ run.group }}</SelectLabel
              >
              <!-- Its own element, so the refusal it writes is not Reka's: Reka writes its own
                   `aria-disabled` and `data-disabled` over what is handed to the item. No
                   `data-disabled` here: Reka's arrows pass by an item that has it. -->
              <SelectItem
                v-for="option in run.options"
                :key="option.value"
                :value="optionToken(option.value)"
                :text-value="`${option.label} ${option.description ?? ''}`"
                as-child
                @select="selectOption(option, $event)"
              >
                <div
                  v-tooltip.detail="{ text: option.title, words: option.label }"
                  class="choice-option"
                  :class="{ 'has-icon': option.icon }"
                  :aria-disabled="refusedMark(option.disabled)"
                >
                  <ControlIcon
                    v-if="option.icon"
                    class="choice-icon"
                    :name="option.icon"
                    :size="18"
                  />
                  <SelectItemText as-child>
                    <span class="choice-value">
                      <slot
                        name="option"
                        :option="option"
                        ><strong class="choice-title one-line">{{ option.label }}</strong></slot
                      >
                      <small
                        v-if="option.description"
                        v-tooltip.clipped="option.description"
                        class="choice-note one-line"
                        >{{ option.description }}</small
                      >
                    </span>
                  </SelectItemText>
                  <SelectItemIndicator
                    ><ControlIcon
                      class="choice-check"
                      name="check"
                  /></SelectItemIndicator>
                </div>
              </SelectItem>
            </component>
            <p
              v-if="!filtered.length"
              class="choice-empty"
            >
              {{ emptyLabel }}
            </p>
          </SelectViewport>
        </SelectContent>
      </SelectPortal>
    </SelectRoot>
  </div>
</template>

<style>
.choice-select {
  min-width: 0;
}

.choice-trigger {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 18px;
  gap: var(--space-3);
  align-items: center;
  width: 100%;
  min-height: var(--size-control-height);
  padding: calc(var(--space-2) - var(--space-half)) var(--space-3);
  border: 0;
  color: var(--color-text);
  text-align: left;
  background: var(--color-choice-trigger-fill, var(--color-control-surface));
  border-radius: var(--radius-control);
  cursor: pointer;

  /* A forced palette clears the fill that made this a control; see `VButton`. */
  @media (forced-colors: active) {
    outline: 1px solid ButtonText;
    outline-offset: -1px;
  }
}

/* The icon is as large as the chevron at the other end and as every other glyph beside a word:
   at 24px it outweighed the value it stands for, and one select looked like another set's. The
   trigger and the list item are the same control and take the same size. */
.choice-trigger.has-icon {
  grid-template-columns: 18px minmax(0, 1fr) 18px;
  column-gap: var(--space-2);
}

/* The compact trigger stands as tall as the segmented track beside it, and is no wider than
   its value needs, as a compact segment is. */
.choice-select.size-compact .choice-trigger {
  gap: var(--space-2);
  padding: 0 var(--space-2) 0 var(--space-3);
}

/* In a table's heading the trigger says what its neighbours say, in their font and with the
   least around it: at a phone's width a compact trigger's 46px left «Обновлено» 56 of its 77. */
.choice-select:is(.size-fact, .size-heading) .choice-trigger {
  grid-template-columns: minmax(0, 1fr) 14px;
  gap: var(--space-1);
  padding: 0 var(--space-1) 0 var(--space-2);
}

.choice-select.size-fact .choice-trigger {
  border-block: var(--space-1) solid transparent;
  background-clip: padding-box;
}

.choice-select.size-heading .choice-trigger {
  .choice-title {
    font: var(--font-name);
  }
}

/* A host on another ramp, the chrome, names its two fills through `--color-choice-trigger-fill`
   and `--color-choice-trigger-fill-hover` rather than restyling these states from outside, which
   lit up a disabled trigger on hover: the host's rule had no `:not(:disabled)` in it. */
.choice-trigger:hover:not([aria-disabled='true']),
.choice-trigger[data-state='open'] {
  background-color: var(--color-choice-trigger-fill-hover, var(--color-surface-active));
}

.choice-trigger[aria-disabled='true'] {
  opacity: 0.55;
  cursor: not-allowed;
}

/* Each glyph's size is the one it is drawn at (`size` on the icon): 18 for an option's
   identity and for the chevron, 14 in a heading's, 20 for the check and the search. */
.choice-chevron {
  color: var(--color-text-muted);
  transition: transform var(--duration-quick) var(--ease-out);

  .choice-trigger[data-state='open'] & {
    transform: rotate(180deg);
  }
}

/* Cut a step outside its box. A word trimmed to its capitals (`.trimmed-word`) fills the box from
   the baseline to the capitals' tops, so a cut at its edge took the tail of «д» and the breve of
   «й»; and the ring of cancelled work, wider than the dot it stands in place of, reaches past the
   box's start. A cut sideways only takes no margin: a browser reads one where both ways are cut. */
.choice-value {
  min-width: 0;
  overflow: clip;
  overflow-clip-margin: var(--space-1);
}

/* What the host draws stands in a box and not on a line of text, where an inline box hangs from
   the line's baseline: a state's word stood 0.75px under the facts beside the trigger. The track
   is told its width, or a long label holds the trigger open and no ellipsis ever appears. */
.choice-value-content {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
}

.choice-title {
  display: block;
  font: var(--font-name);

  &.placeholder {
    color: var(--color-text-muted);
  }
}

.choice-note {
  display: block;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

@media (prefers-reduced-motion: reduce) {
  .choice-chevron {
    transition: none;
  }
}
</style>

<style src="@/shared/ui/choiceList.css"></style>
<style scoped src="@/shared/ui/highlightedRow.css"></style>

<style scoped>
/* What a host draws in an option's place — a state with its dot, a priority with its glyph — is
   held to the row's width, so its word gives way and ends in its own ellipsis, as the default
   title does, and the row's hint says the option's words whole. Unheld, an inline box as wide
   as its word ran past the row and was cut with no ellipsis and nothing to read it by. */
.choice-value > :slotted(*) {
  max-width: 100%;
}
</style>

<style scoped src="@/shared/ui/reach.css"></style>
