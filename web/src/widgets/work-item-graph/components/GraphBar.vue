<script setup lang="ts">
/**
 * What the field is showing, and how much of it.
 *
 * The two filter buttons carry their own counts, so the choice states its
 * consequence rather than making the operator switch to find out. The frontier
 * count on the right is the one number worth the accent: it is the work that could
 * start now. What the marks on the field mean opens from the «i» beside it
 * (`GraphLegend`, the `key` slot), so a reader who knows them sees the field alone.
 *
 * Scoped to a chain, the filter gives way to a chip naming the chain — the way
 * back to the whole space. The chip counts the whole chain; the field draws its
 * open part, and a switch beside the chip says how many closed members that
 * leaves out and draws them.
 *
 * A branch of the chain the card chose has a chip of its own beside the chain's,
 * and letting it go gives the field back the whole chain.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import ChainScopeChip from '@/entities/work-item/components/ChainScopeChip.vue'

import type { ChainScope } from '@/shared/api/planningChainApi.ts'
import InfoTip from '@/shared/ui/InfoTip.vue'
import ScopeChip from '@/shared/ui/ScopeChip.vue'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'
import ToggleSwitch from '@/shared/ui/ToggleSwitch.vue'

const props = defineProps<{
  /** The branch of the chain the field is framed on: a goal's reference, `''` for none. */
  branch: string | null
  chain: { reference: string; scope: ChainScope; total: number } | null
  hiddenDone: number
  /** There is a mark on the field to explain. */
  keyed: boolean
  openTotal: number
  readyCount: number
  showDone: boolean
}>()

const emit = defineEmits<{
  'exit-branch': []
  'exit-chain': []
  'update:showDone': [value: boolean]
}>()
const { t } = useI18n()
const filter = computed(() => (props.showDone ? 'all' : 'open'))
const branchName = computed(() =>
  props.branch === '' ? t('workItem.chain.noParent') : (props.branch ?? ''),
)
const options = computed(() => [
  { value: 'open' as const, label: t('graph.openOnly', { count: props.openTotal }) },
  {
    value: 'all' as const,
    label: t('graph.all', { count: props.openTotal + props.hiddenDone }),
  },
])

function updateFilter(value: 'all' | 'open') {
  emit('update:showDone', value === 'all')
}

/** The one switch is a chain's, for its closed members; the whole space has none. */
const switchShown = computed(() => props.chain !== null && props.hiddenDone > 0)
</script>

<template>
  <div class="graph-bar">
    <ChainScopeChip
      v-if="chain"
      class="graph-chip"
      :chain="chain"
      :count="chain.total"
      @exit="emit('exit-chain')"
    />
    <SegmentedControl
      v-else
      class="graph-filter"
      size="compact"
      :label="t('graph.title')"
      :model-value="filter"
      :options="options"
      @update:model-value="updateFilter"
    />
    <ScopeChip
      v-if="chain && branch !== null"
      class="graph-branch-chip"
      :label="t('graph.branchChip', { name: branchName })"
      :exit-label="t('graph.branchExit', { name: branchName })"
      @exit="emit('exit-branch')"
    />
    <ToggleSwitch
      v-if="switchShown"
      class="graph-closed"
      :label="t('graph.closedToggle')"
      :model-value="showDone"
      :on-label="t('graph.closed', { count: hiddenDone })"
      :off-label="t('graph.closed', { count: hiddenDone })"
      @update:model-value="(value) => emit('update:showDone', value)"
    />
    <span class="graph-frontier-count">
      {{ t('graph.frontier', { count: readyCount }) }}
      <InfoTip
        v-if="keyed"
        :label="t('graph.key')"
      >
        <slot name="key" />
      </InfoTip>
    </span>
  </div>
</template>

<style scoped>
.graph-bar {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-5);
  align-items: center;
  padding: var(--space-1) 0 var(--space-3);
}

.graph-frontier-count {
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;
  margin-inline-start: auto;
  color: var(--color-action-primary);
  font: var(--font-line);
}

@container workspace (width <= 586px) {
  .graph-bar {
    gap: var(--space-2);
    padding-block-end: var(--space-1);
  }

  /* A finger's target reaches past the key's sign, and the field's edge is no place for it. */
  .graph-frontier-count {
    padding-inline-end: var(--space-2);
  }
}
</style>
