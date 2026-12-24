<script setup lang="ts">
/**
 * The values a `SearchCombobox` of several holds, each a chip before the typed text with
 * a button that takes it out. The field owns which values they are and what taking one out
 * does; this draws them.
 *
 * A chip is the board filter's, one step above the field's fill, with a transparent edge
 * for a forced palette to draw where it clears every fill. Its name stays on one line and
 * ends in an ellipsis; the whole of it is in the list and in its button's name. A name the host
 * gave runs, as an option's (`ChoiceOption.runs`), is drawn in them: a task's code as code.
 */
import { vTextRuns } from '@/shared/ui/textRuns.ts'
import type { TextRun } from '@/shared/ui/textRuns.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

defineProps<{
  chips: readonly { label: string; value: string; runs?: readonly TextRun[] }[]
  disabled: boolean
  /** The name of a chip's remove button. */
  removeLabel: (label: string) => string
}>()
const emit = defineEmits<{ remove: [index: number] }>()
</script>

<template>
  <ul class="combo-chips">
    <li
      v-for="(chip, index) in chips"
      :key="chip.value"
      class="combo-chip"
    >
      <span
        v-if="chip.runs"
        v-text-runs="chip.runs"
        v-tooltip.clipped="chip.label"
        class="combo-chip-name one-line"
      />
      <span
        v-else
        v-tooltip.clipped="chip.label"
        class="combo-chip-name one-line"
        >{{ chip.label }}</span
      >
      <button
        class="combo-chip-remove"
        type="button"
        :aria-label="removeLabel(chip.label)"
        :disabled="disabled"
        @click="emit('remove', index)"
      >
        <VIcon
          name="close"
          :size="14"
        />
      </button>
    </li>
  </ul>
</template>

<style scoped>
.combo-chips {
  display: contents;
}

.combo-chip {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
  min-width: 0;
  max-width: 22ch;
  min-height: var(--size-control-inline);
  padding: 0 var(--space-1) 0 var(--space-2);
  border: 1px solid transparent;
  font: var(--font-detail);
  background: var(--color-surface-active);
  border-radius: var(--radius-control);
}

.combo-chip-remove {
  display: inline-grid;
  place-items: center;

  /* The chip's height, not a control row's: the base rule's height stood the chip and
     the field round it taller than the field beside it. */
  min-block-size: 0;
  padding: 0;
  border: 0;
  color: var(--color-text-muted);
  background: transparent;
  border-radius: var(--radius-status);
  cursor: pointer;

  &:hover:not(:disabled) {
    color: var(--color-text);
  }

  &:focus-visible {
    outline: var(--size-focus-ring) solid var(--color-focus-ring);
    outline-offset: var(--space-hair);
  }
}
</style>
