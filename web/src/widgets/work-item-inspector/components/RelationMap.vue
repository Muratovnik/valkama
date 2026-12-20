<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import RelationBranch from '@/widgets/work-item-inspector/components/RelationBranch.vue'
import { BRANCH_PREVIEW, relationMap } from '@/widgets/work-item-inspector/utils/relationMap.ts'

import type { WorkItemChain } from '@/shared/api/planningChainApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = defineProps<{
  item: WorkItem
  chain?: WorkItemChain | null
}>()
const emit = defineEmits<{ open: [reference: string] }>()
const opened = defineModel<Record<string, boolean>>('opened', { required: true })
const { t } = useI18n()
const diagram = computed(() => relationMap(props.item, props.chain))
// Keep the chain and the direct links in reach when many branches have
// neighbours of their own. An explicit choice survives a return to the card.
const visible = computed(() => opened.value.map ?? diagram.value.count <= 2 * BRANCH_PREVIEW)
</script>

<template>
  <VDisclosure
    v-if="diagram.count"
    heading="h3"
    :open="visible"
    @update:open="(map) => (opened = { ...opened, map })"
  >
    <template #summary>{{ t('workItem.chain.diagram') }} · {{ diagram.count }}</template>
    <ul
      v-if="visible"
      class="map-roots"
      :aria-label="t('workItem.chain.diagram')"
    >
      <RelationBranch
        v-for="node in diagram.roots"
        :key="node.reference"
        v-model:opened="opened"
        :node="node"
        :current="item.reference"
        @open="emit('open', $event)"
      />
    </ul>
  </VDisclosure>
</template>

<style scoped>
.map-roots {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
  padding: 0;
  margin: 0;
  list-style: none;
}
</style>
