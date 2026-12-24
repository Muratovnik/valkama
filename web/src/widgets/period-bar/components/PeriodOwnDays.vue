<script setup lang="ts">
/**
 * The first and the last day of a period of the reader's own as two fields: in the panel a period
 * bar opens over the page (`PeriodDaysPanel`), and in the Work filter's panel. A last day before
 * the first says so under both, in a line as wide as they are.
 */
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import FieldError from '@/shared/ui/FieldError.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{
  /** The first day, `2030-03-04`. */
  from: string
  /** The last day. */
  to: string
  /** The day the read was asked on, the last a field can name. */
  today: string
}>()
/** A day of the period set anew. */
const emit = defineEmits<{ days: [next: { from: string } | { to: string }] }>()

const { t } = useI18n()
const errorId = useId()
const reversed = computed(() => Boolean(props.from && props.to) && props.to < props.from)
/** The last day's field is what the words under the fields are about. */
const describedby = computed(() => (reversed.value ? errorId : undefined))
</script>

<template>
  <div class="period-own-days">
    <div class="period-bar-days">
      <VTextInput
        class="period-bar-day"
        type="date"
        size="compact"
        :label="t('period.from')"
        :model-value="from"
        :max="today"
        hide-label
        @update:model-value="(value) => emit('days', { from: String(value) })"
      />
      <span
        class="period-bar-days-dash"
        aria-hidden="true"
        >–</span
      >
      <VTextInput
        class="period-bar-day"
        type="date"
        size="compact"
        :describedby="describedby"
        :invalid="reversed"
        :label="t('period.to')"
        :model-value="to"
        :max="today"
        hide-label
        @update:model-value="(value) => emit('days', { to: String(value) })"
      />
    </div>
    <FieldError
      v-if="reversed"
      :id="errorId"
      role="alert"
    >
      {{ t('period.reversed') }}
    </FieldError>
  </div>
</template>

<style scoped>
.period-own-days {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.period-bar-days {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
}

/* As wide as a date of the widest figures needs beside the calendar's button, «28.08.2026». */
.period-bar-day {
  inline-size: 8.25rem;
}

.period-bar-days-dash {
  color: var(--color-text-muted);
}

/* The narrowest phone has no room for the two side by side: each takes a row, and no dash is left
   at the end of the first. */
@container (width < 20rem) {
  .period-bar-day {
    inline-size: 100%;
  }

  .period-bar-days-dash {
    display: none;
  }
}
</style>
