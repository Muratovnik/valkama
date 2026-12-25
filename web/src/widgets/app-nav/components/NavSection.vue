<script setup lang="ts">
/**
 * A section of the left panel: its name, which folds it, the actions on it, and its rows. The
 * panel scrolls as a whole, so a section never has a scroller of its own; a long one is cut to
 * its first rows by its host.
 *
 * Where a section can be searched its field opens from the heading, over the rows, and unfolds
 * them. Escape clears the words first and puts the field away next. In a panel of its own the
 * section stands open under the panel's title (`headless`), with the field in sight.
 *
 * `data-nav-activity` marks the rows a conversation can be opened from: focus that comes back
 * after its row has gone lands on the heading (`useWorkspaceFocus`).
 */
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{
  label: string
  /** The panel over it is titled with the section's own name. */
  headless?: boolean
  /** Alt+Shift with an arrow moves the section among the panel's others. */
  order?: { keys?: string; shortcut: (event: KeyboardEvent) => void }
  /** What the search looks for, in words; without them there is no search. */
  search?: string
  touch?: boolean
}>()
const expanded = defineModel<boolean>('expanded', { default: true })
const words = defineModel<string>('words', { default: '' })
const { t } = useI18n()

const listId = useId()
const fieldId = useId()
const open = computed(() => props.headless || expanded.value)
const headSize = computed(() => (props.touch ? 'default' : 'inline'))
const arrow = computed(() => (expanded.value ? 'chevron-down' : 'chevron-right'))
const searching = ref(false)
const fieldShown = computed(() => props.headless || searching.value)
const fieldSize = computed(() => (props.touch ? 'default' : 'compact'))
const heading = useTemplateRef<HTMLElement>('heading')
const trigger = useTemplateRef<InstanceType<typeof VButton>>('trigger')
const field = useTemplateRef<InstanceType<typeof VTextInput>>('field')

async function toggleSearch() {
  searching.value = !searching.value
  if (searching.value) expanded.value = true
  else words.value = ''
  await nextTick()
  placeFocus(searching.value ? field.value?.control() : trigger.value?.$el)
}

function escape(event: KeyboardEvent) {
  if (event.isComposing || (!words.value && props.headless)) return
  if (!words.value && event.target !== field.value?.control()) return
  event.preventDefault()
  event.stopPropagation()
  if (!words.value) {
    void toggleSearch()
    return
  }
  words.value = ''
  placeFocus(field.value?.control())
}

const shortcut = (event: KeyboardEvent) => props.order?.shortcut(event)
defineExpose({ focusHeading: () => placeFocus(heading.value ?? field.value?.control()) })
</script>

<template>
  <section
    class="nav-section"
    :class="{ 'nav-section-touch': touch }"
    :aria-label="label"
  >
    <header
      v-if="!headless"
      class="section-head reveal-row"
      data-order-row
    >
      <button
        ref="heading"
        class="section-name"
        type="button"
        :aria-expanded="expanded"
        :aria-controls="listId"
        :aria-keyshortcuts="order?.keys"
        @keydown="shortcut"
        @click="expanded = !expanded"
      >
        <span
          v-tooltip.clipped="label"
          class="one-line"
          >{{ label }}</span
        >
        <VIcon
          class="section-arrow"
          :class="{ reveal: expanded }"
          :name="arrow"
          :size="14"
        />
      </button>
      <div class="section-order reveal"><slot name="order" /></div>
      <VButton
        v-if="search"
        ref="trigger"
        v-tooltip.name="search"
        variant="ghost"
        :size="headSize"
        :aria-label="search"
        :aria-expanded="fieldShown"
        :aria-controls="fieldId"
        icon
        @click="toggleSearch"
      >
        <VIcon
          name="search"
          :size="16"
        />
      </VButton>
      <slot name="actions" />
    </header>
    <!-- Escape from a filtered result clears the filter before anything else. -->
    <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -->
    <div
      v-show="open"
      :id="listId"
      class="section-body"
      data-nav-activity
      @keydown.esc.capture="escape"
    >
      <VTextInput
        v-if="search"
        v-show="fieldShown"
        ref="field"
        v-model="words"
        class="section-search"
        type="search"
        autocomplete="off"
        :control-id="fieldId"
        :label="search"
        :placeholder="t('liveWork.searchShort')"
        :size="fieldSize"
        :spellcheck="false"
        hide-label
      />
      <slot />
    </div>
  </section>
</template>

<style scoped src="@/shared/ui/reveal.css"></style>
<style scoped>
.nav-section {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
}

/* The name starts where the icons of the entries above do, so it heads both columns under it. */
.section-head {
  display: flex;
  align-items: center;
  min-height: var(--size-control-height);
  padding-inline-end: var(--space-1);
}

.section-name {
  display: flex;
  flex: 1;
  gap: var(--space-1);
  align-items: center;
  min-width: 0;
  min-height: var(--size-control-height);
  padding: 0;
  padding-inline-start: var(--space-nav-inset);
  border: 0;
  color: var(--color-navigation-text-muted);
  font: var(--font-detail);
  text-align: start;
  background: none;
  border-radius: var(--radius-control);
  cursor: pointer;

  &:hover {
    color: var(--color-text-on-dark);
  }

  &:focus-visible {
    outline-offset: calc(-1 * var(--size-focus-ring));
  }
}

.section-arrow {
  flex: none;
}

.section-order {
  display: flex;
}

.section-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
}

.section-search {
  --color-control-surface: var(--color-navigation-raised);
  --color-rule-strong: var(--color-navigation-text-muted);
  --color-text: var(--color-text-on-dark);
  --color-text-muted: var(--color-navigation-text-muted);
  --color-action-primary: var(--color-text-on-dark);

  min-width: 0;
  margin: 0 var(--space-1) var(--space-2);
  color-scheme: dark;
}
</style>
