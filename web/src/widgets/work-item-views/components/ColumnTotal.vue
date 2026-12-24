<script setup lang="ts">
/**
 * A state's name and how many cards its column holds (`data-column-total`), on one line. The
 * grouped and the plain board head their columns with it, so the two read alike.
 *
 * A column of work under way counts what is worked on. Beside it stand, on the same line, so
 * neither moves a tile as it comes and goes: how many of the column's tasks wait, where the
 * column has no head of its own for them (`waiting`), and the agents at work on a task nothing
 * names (`unplaced`, `data-unplaced-agents`), who are in no column.
 */
import { useI18n } from 'vue-i18n'

import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const props = defineProps<{
  count: number
  /** What the head says under the pointer. */
  hint?: string
  unplaced?: number
  waiting?: number
}>()

const { t } = useI18n()
</script>

<template>
  <div
    v-tooltip.detail="props.hint"
    class="column-total"
  >
    <slot />
    <span
      class="column-count"
      data-column-total
      >{{ props.count }}</span
    >
    <span
      v-if="props.waiting"
      class="column-aside"
      data-column-waiting
      >{{ t('workItem.work.waitingBeside', { count: props.waiting }) }}</span
    >
    <span
      v-if="props.unplaced"
      v-tooltip.detail="t('workItem.work.unplacedWhole', { count: props.unplaced }, props.unplaced)"
      class="column-aside gives-way one-line"
      data-unplaced-agents
      >{{ t('workItem.work.unplaced', { count: props.unplaced }) }}</span
    >
  </div>
</template>

<style scoped>
/* One line in every lane, so their tiles start level; the total always travels with the state. */
.column-total {
  --color-state-dot: currentcolor;

  display: flex;
  column-gap: var(--space-2);
  align-items: center;
  min-width: 0;
}

.column-count,
.column-aside {
  flex: none;
  color: var(--color-text-tertiary);
  font: var(--font-line);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* It takes only the room the state's name and the count leave, so short of it the name is whole. */
.column-aside.gives-way {
  flex: 1 1 0;
  min-inline-size: 0;
  max-inline-size: max-content;
}
</style>
