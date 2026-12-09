<script setup lang="ts">
/**
 * A part's actions on one row, its slot each a child of one line, and the words of its read again
 * that failed (`RefreshFailed`, `failed`): beside the actions in room the row keeps for them while
 * nothing failed, where the row holds both on one line, and where it does not, as on a phone, in
 * the actions' place while the failure lasts, the actions out of sight and reach until the words
 * go. So the row keeps no empty line for words rarely said, and nothing under it moves when they
 * are said or taken away. Said in room of their own on a phone, the words took a line under the
 * actions and moved what stands under them 36px down; held there, that line stood empty.
 *
 * What the row needs is counted from each action's own width and the words', which no line break
 * and neither place changes, while the row is as wide as its container: so choosing a place never
 * changes what it is chosen by, and a resize of any of them chooses again.
 */
import { ref, useTemplateRef } from 'vue'

import { useResizeObserver } from '@vueuse/core'

import RefreshFailed from '@/pages/analytics/components/RefreshFailed.vue'

defineProps<{
  /** Whether the read again failed. */
  failed: boolean
}>()
/** Read again. */
const emit = defineEmits<{ retry: [] }>()

const row = useTemplateRef<HTMLElement>('row')
const actions = useTemplateRef<HTMLElement>('actions')
const words = useTemplateRef<{ $el: HTMLElement }>('words')

/** Whether the words stand in the actions' place; until measured, they do. */
const inPlace = ref(true)

/** The room between the items of `box` across, as it is laid out. */
const columnGap = (box: Element) => Number.parseFloat(getComputedStyle(box).columnGap) || 0

function choose() {
  const [line, own, said] = [row.value, actions.value, words.value?.$el]
  if (!line || !own || !said) return
  const parts = [...own.children, said].map((part) => part.getBoundingClientRect().width)
  const needs =
    parts.reduce((sum, width) => sum + width, 0) +
    Math.max(0, own.children.length - 1) * columnGap(own) +
    columnGap(line)
  // Half a pixel is rounding, not words past the row's end.
  inPlace.value = needs > line.getBoundingClientRect().width + 0.5
}

useResizeObserver(() => [row.value, actions.value, words.value?.$el], choose)
</script>

<template>
  <div
    ref="row"
    class="actions-row"
    :class="{ 'actions-row-in-place': inPlace }"
  >
    <span
      ref="actions"
      class="actions-row-own"
      :class="{ 'actions-row-unseen': inPlace && failed }"
    >
      <slot />
    </span>
    <RefreshFailed
      ref="words"
      class="actions-row-failed"
      :failed="failed"
      held
      @retry="emit('retry')"
    />
  </div>
</template>

<style scoped>
/* Beside each other where the row holds both; else one cell as wide and as tall as the larger of
   the two, each standing at its start. */
.actions-row {
  display: grid;
  grid-template-columns: auto auto;
  column-gap: var(--space-4);
  justify-content: start;
  align-items: center;
}

.actions-row-in-place {
  grid-template-columns: minmax(0, 1fr);

  > .actions-row-own,
  > .actions-row-failed {
    grid-area: 1 / 1;
    justify-self: start;
  }
}

/* The actions, on one line while it fits. */
.actions-row-own {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  align-items: center;
  min-width: 0;
}

/* The actions while the words stand in their place: their room kept, none seen or reached. */
.actions-row-unseen {
  visibility: hidden;
}
</style>
