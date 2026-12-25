<script setup lang="ts">
/**
 * The bar of a find of the interface's own, a list's (`WorkItemListFind.vue`) or a conversation's
 * (`TranscriptConversation.vue`): the term, which match is current of how many, the steps between
 * them, and the way out.
 *
 * It stands over the top end corner of what it searches, as the browser's find bar stands over a
 * page: the rows scroll under it and opening it moves nothing. How far from that corner is its
 * host's to say (`--find-bar-top`, `--find-bar-end`). It is a search landmark with the name its
 * host gives it; the count is a polite status, so a step is heard as «3 of 12» and a term
 * that matches nothing as «No matches», and the field is described by it.
 *
 * It is a control of the screen and is not printed.
 *
 * Enter in the field steps on and Shift+Enter back; in a conversation, read from its end, Enter
 * goes up (`enter`), as a terminal's find does. Escape anywhere in the bar closes it. The steps
 * stay focusable while there is nothing to step to, which is how a change of the list that leaves
 * no match keeps focus where it was. The count is as wide as its widest form for the matches there
 * are, so walking them moves none of the bar's buttons.
 */
import { computed, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useEventListener } from '@vueuse/core'

import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = withDefaults(
  defineProps<{
    /** The current match's order among them, from 0; -1 with none. */
    at: number
    modelValue: string
    placeholder: string
    /** What the search landmark is called: what is searched. */
    region: string
    /** Whether a term is being looked for. */
    searching: boolean
    total: number
    /** Which way Enter goes. */
    enter?: 1 | -1
    /** The words for no match, where they have to say what was searched. */
    none?: string
    /** What stands in the count's place while there is none: still looking, or the find failed. */
    notice?: 'failed' | 'reading'
  }>(),
  { enter: 1, none: undefined, notice: undefined },
)

const emit = defineEmits<{
  'close': []
  'step': [by: 1 | -1]
  'update:modelValue': [text: string]
}>()

const { n, t } = useI18n()
const countId = `find-count-${useId()}`
const root = useTemplateRef<HTMLElement>('root')
const field = useTemplateRef<InstanceType<typeof VTextInput>>('field')

const count = computed(() => {
  if (!props.searching) return ''
  if (props.notice) return t(`find.${props.notice}`)
  if (!props.total) return props.none ?? t('find.none')
  return t('find.count', { at: n(Math.max(props.at, 0) + 1), total: n(props.total) })
})
const widest = computed(() =>
  props.total ? t('find.count', { at: n(props.total), total: n(props.total) }) : '',
)
/** With nothing to step to. A find that failed is asked again by a step. */
const stuck = computed(() => (props.total || props.notice === 'failed' ? undefined : 'true'))

function fieldKeys(event: KeyboardEvent) {
  if (event.key !== 'Enter' || event.isComposing) return
  event.preventDefault()
  const back = props.enter === 1 ? -1 : 1
  emit('step', event.shiftKey ? back : props.enter)
}

useEventListener(root, 'keydown', (event: KeyboardEvent) => {
  if (event.key !== 'Escape' || event.isComposing) return
  event.preventDefault()
  event.stopPropagation()
  emit('close')
})

defineExpose({
  element: () => root.value,
  /** Focus in the field, its text selected, so typing replaces the last term. */
  takeFocus() {
    const control = field.value?.control()
    placeFocus(control)
    if (control instanceof HTMLInputElement) control.select()
  },
})
</script>

<template>
  <div
    ref="root"
    class="find-bar reach-compact-row"
    role="search"
    :aria-label="region"
  >
    <VTextInput
      ref="field"
      class="find-bar-field"
      size="compact"
      autocomplete="off"
      :spellcheck="false"
      :label="t('find.label')"
      :placeholder="placeholder"
      :describedby="countId"
      :model-value="modelValue"
      hide-label
      @update:model-value="(text) => emit('update:modelValue', text)"
      @keydown="fieldKeys"
    />
    <span
      :id="countId"
      class="find-bar-count"
      role="status"
    >
      <span
        class="find-bar-widest"
        aria-hidden="true"
        >{{ widest }}</span
      >
      <span class="find-bar-now">{{ count }}</span>
    </span>
    <VButton
      v-tooltip.name="t('find.previous')"
      variant="ghost"
      size="compact"
      :aria-label="t('find.previous')"
      :aria-disabled="stuck"
      icon
      @click="emit('step', -1)"
    >
      <VIcon
        name="arrow-up"
        :size="16"
      />
    </VButton>
    <VButton
      v-tooltip.name="t('find.next')"
      variant="ghost"
      size="compact"
      :aria-label="t('find.next')"
      :aria-disabled="stuck"
      icon
      @click="emit('step', 1)"
    >
      <VIcon
        name="arrow-down"
        :size="16"
      />
    </VButton>
    <VButton
      v-tooltip.name="t('find.close')"
      variant="ghost"
      size="compact"
      :aria-label="t('find.close')"
      icon
      @click="emit('close')"
    >
      <VIcon
        name="close"
        :size="16"
      />
    </VButton>
  </div>
</template>

<style scoped>
/* Over the top end corner of what it searches, at the room its host declares; as wide as a term
   and its count need, and no wider than the host leaves. A floating surface, lifted as a choice
   list is. */
.find-bar {
  position: absolute;
  inset-block-start: var(--find-bar-top);
  inset-inline-end: var(--find-bar-end);
  z-index: 2;
  display: flex;
  align-items: center;
  inline-size: min(24rem, calc(100% - var(--find-bar-end) - var(--space-2)));
  padding: var(--space-1);
  border: 1px solid var(--color-rule-strong);
  color: var(--color-text);
  background: var(--color-surface);
  border-radius: var(--radius-control);
  box-shadow: 0 14px 34px var(--color-shadow);

  @media print {
    display: none;
  }
}

.find-bar-field {
  flex: 1 1 0;
  min-width: 0;
}

/* The words and the room of their widest form in one cell, at the steps' side. */
.find-bar-count {
  display: inline-grid;
  flex: 0 0 auto;
  justify-items: end;
  padding-inline: var(--space-1);
  color: var(--color-text-muted);
  font: var(--font-detail);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.find-bar-widest,
.find-bar-now {
  grid-area: 1 / 1;
}

.find-bar-widest {
  visibility: hidden;
}

/* A host narrower than the bar's measure gives the term a line of its own, and the count
   and the steps the line under it: on one line at 390px the field kept three letters'
   room beside «Нет совпадений». */
@container (width < 25rem) {
  .find-bar {
    flex-wrap: wrap;
  }

  .find-bar-field {
    flex-basis: 100%;
  }

  .find-bar-count {
    flex: 1 1 auto;
    justify-items: start;
  }
}
</style>

<style scoped src="@/shared/ui/reach.css"></style>
