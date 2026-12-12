<script setup lang="ts">
/**
 * What stands in the strip above the field's flow: the key, or in a
 * phone-wide workspace the frontier count.
 *
 * Narrow, the bar has no room for the count and opens the key under its
 * options button instead, so the count takes the key's place and stays in
 * sight. Either way it is off the flow, so no node is ever drawn under it.
 */
import { useI18n } from 'vue-i18n'

import GraphLegend from '@/widgets/work-item-graph/components/GraphLegend.vue'

import type { ChainGroup } from '@/shared/api/planningChainGroups.ts'
import type { LiveSign } from '@/shared/lib/liveSign.ts'

defineProps<{
  groups: readonly ChainGroup[]
  hasEdges: boolean
  keepDone: boolean
  /** Some live work on the field goes on now, so its line is drawn live. */
  moving: boolean
  /** The one state a group's members share, which the key says in the group's place. */
  names: Readonly<Record<ChainGroup, string | null>>
  readyCount: number
  /** The sessions' signs the cards on the field draw. */
  signs: readonly LiveSign[]
  /** A drawn card would go muted far out. */
  holds?: boolean
  /** A link a fold hides: the lines' place is kept. */
  keepEdges?: boolean
  /** The groups whose place the key keeps beside those drawn. */
  kept?: readonly ChainGroup[]
  /** A card a fold hides would: the key keeps that word's place. */
  keptHolds?: boolean
  /** The signs whose place the key keeps beside those drawn. */
  keptSigns?: readonly LiveSign[]
  /** The spaces whose links the read could not read, by key. */
  unread?: readonly string[]
}>()
const { t } = useI18n()
</script>

<template>
  <span class="graph-frontier-on-field">
    {{ t('graph.frontier', { count: readyCount }) }}
    <span class="graph-count-basis">{{ t('graph.frontierBasis') }}</span>
  </span>
  <GraphLegend
    class="graph-legend-on-field"
    :groups="groups"
    :names="names"
    :has-edges="hasEdges"
    :keep-done="keepDone"
    :keep-edges="keepEdges"
    :kept="kept"
    :holds="holds"
    :kept-holds="keptHolds"
    :kept-signs="keptSigns"
    :moving="moving"
    :signs="signs"
    :unread="unread"
  />
</template>

<style scoped>
.graph-frontier-on-field {
  display: none;
}

.graph-count-basis {
  color: var(--color-text-muted);
  font: var(--font-detail);
}

@container workspace (width <= 586px) {
  .graph-legend-on-field {
    display: none;
  }

  .graph-frontier-on-field {
    display: block;
    padding: 0 var(--space-2);
    color: var(--color-action-primary);
    font: var(--font-line);
    background: var(--color-surface-recess);
    border-radius: var(--radius-status);
  }
}
</style>
