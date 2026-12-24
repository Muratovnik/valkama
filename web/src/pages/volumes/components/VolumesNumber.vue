<script setup lang="ts">
/**
 * One number of the Volumes page (`VolumesNumbers`): its figure over its name over its age, or the
 * three on a line where it asks for an action (`line`). A number that opens a place is a button,
 * and one that opens nothing a figure. What it opens and why stand in its hint, which is its
 * description to assistive technology too, absent with none so nothing empty is read out.
 */
import { computed } from 'vue'

import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const props = defineProps<{
  figure: string
  hint: string
  label: string
  /** Its category, `waiting`, `commits` or `unlanded`: the hook a reader of the page takes it by. */
  name: string
  /** Whether a press opens something. */
  opens: boolean
  /** What stands under the name. */
  under: string
  line?: boolean
}>()

const tag = computed(() => (props.opens ? 'button' : 'div'))
const type = computed(() => (props.opens ? 'button' : undefined))
const description = computed(() => props.hint || undefined)
</script>

<template>
  <component
    :is="tag"
    v-tooltip.detail="hint"
    class="volumes-number"
    :type="type"
    :class="{ 'volumes-number-press': opens }"
    :data-number="name"
    :data-line="line"
    :aria-description="description"
  >
    <span
      class="volumes-number-label"
      data-part="label"
      >{{ label }}</span
    >
    <span
      class="volumes-number-figure"
      data-part="figure"
      >{{ figure }}</span
    >
    <span
      class="volumes-number-under"
      data-part="under"
      >{{ under }}</span
    >
  </component>
</template>

<style scoped>
/* A number: its figure over its name over its age, the figure in the ink of the figures. The
   figure stands first, at the number's top, so every figure of a row stands at one height
   whatever lines the names take; under its name, it stood a line lower under a name of two lines
   than under one, and «Коммиты без карточки», three lines, put it 34px under the row's highest.
   The name still comes first to assistive technology, which reads the elements in their order. */
.volumes-number {
  display: grid;
  flex: 1;
  grid-template-rows: auto auto auto;
  align-content: start;
  min-width: 0;
  padding: var(--space-2);
  color: var(--color-text-muted);
  font: var(--font-detail);
  text-align: start;
  background: var(--color-surface);
  border-radius: var(--radius-control);
}

.volumes-number-press {
  cursor: pointer;

  .volumes-number-label {
    text-decoration: underline;
    text-underline-offset: var(--space-half);
  }

  &:hover {
    background: var(--color-surface-hover);
  }

  &[aria-expanded='true'] {
    background: var(--color-surface-active);
  }

  &:focus-visible {
    outline: var(--size-focus-ring) solid var(--color-focus-ring);
    outline-offset: var(--space-hair);
  }
}

.volumes-number-label {
  grid-row: 2;
  overflow-wrap: normal;
}

.volumes-number-figure {
  grid-row: 1;
  color: var(--color-text);
  font: var(--font-heading);
  font-variant-numeric: tabular-nums;
}

.volumes-number-under {
  grid-row: 3;
  color: var(--color-text-tertiary);
  overflow-wrap: normal;

  &:empty {
    display: none;
  }
}

/* What asks for an action is a line: the figure, the name and what stands under it elsewhere. */
.volumes-number[data-line='true'] {
  display: flex;
  flex-wrap: wrap;
  column-gap: var(--space-2);
  align-items: baseline;
  padding-inline: var(--space-3);

  & .volumes-number-figure {
    order: -1;
  }
}
</style>
