<script setup lang="ts">
/**
 * A setting as the screen reads it: what it is on the left, its control on the right. The
 * diagnostics' lines are the same row, with the answer of a check in the control's place.
 */
import { useI18n } from 'vue-i18n'

import { failureSentence } from '@/shared/lib/failureWords.ts'
import type { FailureWords } from '@/shared/lib/failureWords.ts'
import FailureAnswer from '@/shared/ui/FailureAnswer.vue'
import FieldError from '@/shared/ui/FieldError.vue'

defineProps<{
  label: string
  /** The original value in words, supplied only when the current value differs. */
  defaultValue?: string
  /** Why the last change to this row did not hold; it stands under the control. */
  failure?: FailureWords
  hint?: string
  /** For a control that takes its description from this row's hint. */
  hintId?: string
  /** For a control that takes its name from this row's label. */
  labelId?: string
  /**
   * The row stands under the one before it, as an account under its organization: its name and
   * hint are set in, and its control stays in the column every row's control stands in. Set in
   * by the row's own padding, the account's field started 8px off that column beside the name
   * and 16px off it under the name, since the padding narrowed both columns.
   */
  setIn?: boolean
  /**
   * The control column is a stack of several things, as a caption over each of two
   * places or a list of checkboxes: the name stands at its top, on the line of the first.
   */
  stack?: boolean
}>()
defineSlots<{
  /** What stands in the control's column. */
  default?: () => unknown
  /** The hint, where it is more than text. */
  hint?: () => unknown
  /** The label, where it is more than text. */
  label?: () => unknown
  /** A mark before the name; the hint starts under the name, not under the mark. */
  lead?: () => unknown
  /** What opens on request: under the name, and after the control where the row is stacked. */
  more?: () => unknown
}>()
const { t } = useI18n()
</script>

<template>
  <div
    class="settings-row"
    :class="{ stack, 'set-in': setIn, 'with-more': $slots.more }"
  >
    <span
      class="settings-row-identity"
      :class="{ led: $slots.lead }"
    >
      <slot name="lead" />
      <strong
        :id="labelId"
        class="settings-row-label"
        ><slot name="label">{{ label }}</slot></strong
      >
      <small
        v-if="defaultValue"
        class="settings-row-default"
        >{{ t('settings.defaultValue', { value: defaultValue }) }}</small
      >
      <small
        v-if="hint"
        :id="hintId"
        class="settings-row-hint"
        ><slot name="hint">{{ hint }}</slot></small
      >
    </span>
    <div class="settings-row-control">
      <slot />
      <FieldError
        v-if="failure"
        role="alert"
        >{{ failureSentence(failure) }}</FieldError
      >
      <FailureAnswer
        v-if="failure"
        :failure="failure"
      />
    </div>
    <div
      v-if="$slots.more"
      class="settings-row-more"
    >
      <slot name="more" />
    </div>
  </div>
</template>

<style scoped>
.settings-row {
  display: grid;
  grid-template-columns: var(--settings-row-columns, repeat(2, minmax(0, 1fr)));
  gap: var(--size-column-gutter);
  align-items: center;
  min-width: 0;
  padding: var(--space-3) var(--space-4);

  /* The rule is part of the inset, so a row stays on the four-pixel grid. */
  padding-block-end: calc(var(--space-3) - var(--space-hair));
  border-bottom: 1px solid var(--color-rule);

  /* Centred, a name hung half way down a stack, beside nothing it names. On the first
     baseline it stands on the line of the stack's first words, wherever they start in it:
     a caption at the very top, a checkbox's words under the padding of its line. A single
     control stays centred, because a select drawn with a glyph first gives the glyph's foot
     as its baseline, and the name would sink by it. */
  &.stack {
    align-items: baseline;
  }

  /* The control spans both lines, so a tall one leaves no gap between the name and what opens. */
  &.with-more {
    grid-template-rows: auto 1fr;
    row-gap: var(--space-2);

    .settings-row-control {
      grid-area: 1 / 2 / span 2 / 2;
    }
  }

  /* Only the name and hint are set in, as a list's item is: the control keeps its column. The
     name keeps the width it had when the row's own padding set it in, which took half the set-in
     from each column, by reaching that half into the gutter: taken from the name alone, an
     account's «may be two accounts» hint wrapped to a second line at 1440px in Russian and
     moved every row under it. */
  &.set-in .settings-row-identity {
    padding-inline-start: var(--space-4);
    margin-inline-end: calc(var(--space-4) / -2);
  }
}

.settings-row-identity {
  display: grid;
  gap: var(--space-label-value);
  min-width: 0;
  overflow-wrap: anywhere;

  /* The mark has the first column to itself, and every line of words the second. */
  &.led {
    grid-template-columns: auto minmax(0, 1fr);
    column-gap: var(--space-2);
    align-items: baseline;

    .settings-row-label,
    .settings-row-default,
    .settings-row-hint {
      grid-column: 2;
    }
  }

  .settings-row-label {
    font: var(--font-label);
  }

  .settings-row-default {
    font: var(--font-detail);
  }

  .settings-row-hint {
    color: var(--color-text-muted);
    font: var(--font-detail);
  }
}

.settings-row-control {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.settings-row-more {
  min-width: 0;
}

/* Move the whole column at once. A choice that needs more room wraps inside its own control. */
@container workspace (width <= 768px) {
  .settings-row,
  .settings-row.stack {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-3);
    align-items: start;
  }

  .settings-row.with-more .settings-row-control {
    grid-area: auto;
  }

  /* With no column to keep, the control goes in with the name it stands under. */
  .settings-row.set-in {
    padding-inline-start: var(--space-8);

    .settings-row-identity {
      padding-inline-start: 0;
      margin-inline-end: 0;
    }
  }
}
</style>
