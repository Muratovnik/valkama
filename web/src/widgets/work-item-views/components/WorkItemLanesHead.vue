<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

/**
 * The row of state names over the lanes (`WorkItemLanes`): each state's name and how much
 * of it the lanes drawn hold, said once for all of them, for the eye; a lane's cells name
 * their own. Each column offers folding after its count, and a folded one stands here
 * as its narrow strip (`WorkItemColumnFold`), its chevron and its count. A state of work under
 * way counts what is worked on, and how many wait beside it: each lane folds its own.
 */
import ColumnTotal from '@/widgets/work-item-views/components/ColumnTotal.vue'
import WorkItemColumnFold from '@/widgets/work-item-views/components/WorkItemColumnFold.vue'

import { splitWork } from '@/entities/work-item/utils/taskWork.ts'

import type { WorkflowState, WorkItemBrief } from '@/shared/api/planningModel.ts'
import { useStateName } from '@/shared/lib/useStateName.ts'
import SemanticState from '@/shared/ui/SemanticState.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  columns: readonly { items: readonly WorkItemBrief[]; state: WorkflowState }[]
  folded: ReadonlySet<string>
  movingColumn?: string
  /** The agents at work on a task nothing names that this column's head counts. */
  unplaced?: (state: WorkflowState) => number
}>()

const emit = defineEmits<{ fold: [state: WorkflowState] }>()

const { t } = useI18n()
const stateName = useStateName()
const heads = computed(() =>
  props.columns.map(({ items, state }) => {
    const { waiting, working } = splitWork(items)
    return {
      items,
      state,
      count: working.length,
      waiting: waiting.length,
      agents: props.unplaced?.(state),
    }
  }),
)
const isFoldedState = (state: WorkflowState) => props.folded.has(state.state_id)
const columnIsMoving = (state: WorkflowState) => props.movingColumn === state.state_id
const foldLabel = (state: WorkflowState) =>
  t('workItem.columnFold.fold', { state: stateName(state) })
</script>

<template>
  <div class="lanes-head">
    <template
      v-for="{ items, state, count, agents, waiting } in heads"
      :key="state.state_id"
    >
      <WorkItemColumnFold
        v-if="isFoldedState(state)"
        :state="state"
        :items="items"
        compact
        @unfold="emit('fold', state)"
      />
      <div
        v-else
        class="lanes-state"
        :class="{ moving: columnIsMoving(state) }"
        :data-column-track="state.state_id"
      >
        <ColumnTotal
          class="lanes-state-words"
          :count="count"
          :waiting="waiting"
          :unplaced="agents"
        >
          <SemanticState
            class="lanes-state-name"
            dimension="work-item-state"
            :state="state.category"
            :label="stateName(state)"
          />
        </ColumnTotal>
        <VButton
          v-tooltip.name="foldLabel(state)"
          class="lanes-fold"
          variant="ghost"
          size="inline"
          aria-expanded="true"
          :aria-label="foldLabel(state)"
          :data-column-fold="state.state_id"
          icon
          reach
          @click="emit('fold', state)"
        >
          <VIcon
            name="chevron-left"
            :size="16"
          />
        </VButton>
      </div>
    </template>
  </div>
</template>

<style scoped>
.lanes-head {
  position: sticky;
  top: 0;
  z-index: 2;
  display: grid;
  grid-template-columns: subgrid;
  grid-column: 1 / -1;
  min-height: var(--lanes-head-block);
  padding: 0 0 var(--space-2);
  background: var(--color-canvas);
}

.lanes-state {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
  padding-inline: var(--space-3);
  scroll-snap-align: start;
}

.lanes-state-name {
  min-width: 0;
}

.lanes-fold {
  margin-inline-start: auto;
}

.lanes-state.moving {
  position: relative;
  padding-inline-end: min(
    100% - var(--space-3),
    var(--size-control-inline) + var(--space-3) + var(--space-2)
  );

  .lanes-state-words {
    overflow: clip;
  }

  .lanes-fold {
    position: absolute;
    inset-inline-end: min(
      var(--space-3),
      calc((var(--board-fold-width) - var(--size-control-inline)) / 2)
    );
  }
}
</style>
