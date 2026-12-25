<script setup lang="ts">
/**
 * A column folded to a narrow strip (`useColumnFolds`): a chevron, the state's name running
 * down it and its count, the whole strip one press that opens it. Over the lanes the strip
 * is a cell of the row of state names, as narrow, so it keeps the chevron and the count and
 * says its name on hover; the lanes' cells under it hold nothing until it opens.
 *
 * On the flat board a tile dropped on the strip goes to its state, as to an open column.
 *
 * Its name says what the press does and to which column; the count is read after it. As over
 * the open column, it counts what is worked on, and says beside that how many wait.
 */
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import { WORK_ITEMS } from '@/widgets/work-item-views/utils/boardColumns.ts'

import { splitWork } from '@/entities/work-item/utils/taskWork.ts'

import type { WorkflowState, WorkItemBrief } from '@/shared/api/planningModel.ts'
import { useStateName } from '@/shared/lib/useStateName.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  items: readonly WorkItemBrief[]
  state: WorkflowState
  /** Over the lanes: one row high, without the name running down it. */
  compact?: boolean
}>()

const emit = defineEmits<{ unfold: [] }>()

const { t } = useI18n()
const stateName = useStateName()
const name = computed(() => stateName(props.state))
const label = computed(() => t('workItem.columnFold.unfold', { state: name.value }))
const parts = computed(() => splitWork(props.items))
/** Over the lanes the strip is a heading: a tile goes to a cell of its own lane. */
const dropGroup = computed(() => (props.compact ? undefined : WORK_ITEMS))
const waits = computed(() => parts.value.waiting.length)
const waitWords = computed(() =>
  waits.value ? t('workItem.work.waitingBeside', { count: waits.value }) : '',
)
const hint = computed(() => ({ text: label.value, note: waitWords.value }))
const countId = `${useId()}-count`
</script>

<template>
  <button
    v-tooltip.name="hint"
    class="column-fold"
    type="button"
    aria-expanded="false"
    :class="{ compact: props.compact }"
    :aria-label="label"
    :aria-describedby="countId"
    :data-column-fold="props.state.state_id"
    :data-column-track="props.state.state_id"
    :data-drop-group="dropGroup"
    :data-state="props.state.key"
    @click="emit('unfold')"
  >
    <VIcon
      class="fold-chevron"
      name="chevron-right"
      :size="16"
    />
    <span
      v-if="!props.compact"
      v-tooltip.clipped="name"
      class="fold-name one-line"
      aria-hidden="true"
      >{{ name }}</span
    >
    <span
      :id="countId"
      class="fold-count"
      >{{ parts.working.length
      }}<span
        v-if="waitWords"
        class="visually-hidden"
        >{{ `, ${waitWords}` }}</span
      ></span
    >
  </button>
</template>

<style scoped>
/* The strip is the column's ground at its narrow width, and all of it is the press. */
.column-fold {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
  height: 100%;
  min-height: 0;
  padding: var(--space-3) 0;
  border: 0;
  color: var(--color-text-muted);
  font: inherit;
  background: var(--color-surface);
  border-radius: var(--radius-card);
  cursor: pointer;
  scroll-snap-align: start;

  &:hover {
    color: var(--color-text);
  }

  &:focus-visible {
    outline: var(--size-focus-ring) solid var(--color-focus-ring);
    outline-offset: calc(-1 * var(--size-focus-ring));
  }

  @media (forced-colors: active) {
    border: 1px solid currentcolor;
  }

  /* Over the lanes the strip is one row of the row of state names. */
  &.compact {
    flex-direction: column;
    gap: var(--space-1);
    justify-content: center;
    height: auto;
    min-height: var(--size-control-height);
    padding: 0;
    background: none;
    border-radius: var(--radius-control);

    &:hover {
      background: var(--color-surface-hover);
    }
  }
}

.fold-chevron {
  flex: 0 0 auto;
}

.fold-name {
  max-inline-size: 100%;
  padding-inline: var(--space-1);
  font: var(--font-detail);
  writing-mode: vertical-rl;
}

.fold-count {
  color: var(--color-text-tertiary);
  font: var(--font-line);
  font-variant-numeric: tabular-nums;
}
</style>
