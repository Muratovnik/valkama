<script setup lang="ts">
/**
 * The head of the lower part of a column of work under way: how many of its tasks wait with
 * nobody on them, and the press that shows them (`data-waiting-toggle`). Those that wait for
 * the reader's own answer are counted beside it, since a folded group must not hide what only
 * the reader can move. Where nobody works on anything in the column it says so first
 * (`data-nobody-works`), so a column that holds only waiting work does not read as empty.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { waitOf } from '@/entities/work-item/utils/taskWork.ts'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  open: boolean
  waiting: readonly WorkItemBrief[]
  /** Nobody works on anything over it, and the column says so. */
  nobody?: boolean
}>()

const emit = defineEmits<{ keydown: [event: KeyboardEvent]; toggle: [] }>()

const { t } = useI18n()
const asked = computed(() => props.waiting.filter((item) => waitOf(item) === 'question').length)
const chevron = computed(() => (props.open ? 'chevron-down' : 'chevron-right'))
</script>

<template>
  <p
    v-if="props.nobody"
    class="waiting-nobody"
    data-nobody-works
  >
    {{ t('workItem.work.nobody') }}
  </p>
  <button
    class="waiting-toggle"
    type="button"
    :aria-expanded="props.open"
    data-waiting-toggle
    @click="emit('toggle')"
    @keydown="emit('keydown', $event)"
  >
    <VIcon
      class="waiting-chevron"
      :name="chevron"
      :size="16"
    />
    <span class="waiting-words">{{
      t('workItem.work.waitingGroup', { count: props.waiting.length })
    }}</span>
    <span
      v-if="asked"
      class="waiting-asked one-line"
      >{{ t('workItem.work.yourAnswer', { count: asked }) }}</span
    >
  </button>
</template>

<style scoped>
/* A line of the column rather than a sheet of it: the ground of a tile would make it one more
   task. As wide as the column, so a finger finds it anywhere on its line. */
.waiting-toggle {
  display: flex;
  gap: var(--space-1);
  align-items: center;
  inline-size: 100%;
  min-block-size: var(--size-control-height);
  padding: 0 var(--space-2) 0 var(--space-1);
  border: 0;
  color: var(--color-text-muted);
  font: var(--font-line);
  text-align: start;
  background: none;
  border-radius: var(--radius-control);
  cursor: pointer;

  &:hover {
    color: var(--color-text);
    background: var(--color-surface-hover);
  }

  /* Inside its line, as a tile's ring is: a column clips what passes its edge. */
  &:focus-visible {
    outline: var(--size-focus-ring) solid var(--color-focus-ring);
    outline-offset: calc(-1 * var(--size-focus-ring));
  }
}

.waiting-chevron {
  flex: none;
}

.waiting-words {
  flex: none;
  font-variant-numeric: tabular-nums;
}

.waiting-asked {
  min-inline-size: 0;
  margin-inline-start: auto;
  color: var(--color-text);
  font-variant-numeric: tabular-nums;
}

.waiting-nobody {
  padding-inline: var(--space-2);
  margin: 0 0 var(--space-1);
  color: var(--color-text-tertiary);
  font: var(--font-line);
}
</style>
