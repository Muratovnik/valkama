<script setup lang="ts">
/**
 * Where an item stands in the plan: the goal and stages over it, then the work beside it under the
 * nearest of them, in the order it goes, with the item itself marked. A finished neighbour says
 * the day it closed, so what came before the item and what comes after it read off one list.
 *
 * What stands over the item comes with its own chain read (`root.above`), and the work beside it
 * is the parent's contents (`beside`). Until those answer, and where they failed, the parents
 * stand alone.
 *
 * Of many neighbours the few around the item show, and one action opens the rest.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import ChainRows from '@/widgets/work-item-inspector/components/ChainRows.vue'
import { chainOrder } from '@/widgets/work-item-inspector/utils/chainOrder.ts'
import type { ChainReading } from '@/widgets/work-item-inspector/utils/useWorkItemChain.ts'

import { waitingOn } from '@/entities/work-item/utils/waiting.ts'

import type { WorkItemChain } from '@/shared/api/planningChainApi.ts'
import SectionHeader from '@/shared/ui/SectionHeader.vue'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{
  beside: ChainReading
  root: WorkItemChain['root']
  /** The space the item stands in. */
  space: string
}>()
const emit = defineEmits<{ open: [reference: string] }>()
const { t } = useI18n()

const above = computed(() => props.root.above)
const parent = computed(() => above.value.at(-1) ?? null)
/** The parent's contents, and never those of a parent the item has left. */
const plan = computed(() => {
  const { chain } = props.beside
  return chain?.root.work_item_id === parent.value?.work_item_id ? chain : null
})

const neighbours = computed(() =>
  plan.value
    ? chainOrder(plan.value).filter((member) => member.parent_reference === parent.value?.reference)
    : [],
)
const waiting = computed(() =>
  plan.value ? waitingOn(plan.value.edges, plan.value.members) : new Map<string, string>(),
)

/** How many neighbours show at first: the item with two on each side, or as many at an end. */
const NEAR = 5
const allShown = defineModel<boolean>('allShown', { default: false })
const near = computed(() => {
  const at = neighbours.value.findIndex((member) => member.work_item_id === props.root.work_item_id)
  const last = Math.max(0, neighbours.value.length - NEAR)
  const from = Math.min(last, Math.max(0, at - Math.floor(NEAR / 2)))
  return neighbours.value.slice(from, from + NEAR)
})
const items = computed(() => [...above.value, ...(allShown.value ? neighbours.value : near.value)])
/** Each goal or stage under the one before it, and the work under the last. */
const parents = computed(() => {
  const over = new Map(
    above.value.map((one, at) => [one.work_item_id, above.value[at - 1]?.work_item_id ?? null]),
  )
  return (id: string) => (over.has(id) ? over.get(id) : parent.value?.work_item_id) ?? null
})
const moreLabel = computed(() =>
  allShown.value
    ? t('platform.actions.showFewer')
    : t('platform.actions.showAll', { count: neighbours.value.length }),
)
/** Ask for the work beside the item again. */
const retry = () => void props.beside.load()
</script>

<template>
  <section
    v-if="parent"
    class="place"
    :aria-label="t('workItem.chain.place.title')"
  >
    <SectionHeader :title="t('workItem.chain.place.title')" />
    <ChainRows
      :items="items"
      :label="t('workItem.chain.place.table', { reference: root.reference })"
      :parent-of="parents"
      :current="root.work_item_id"
      :folds="false"
      :space="space"
      :waiting="waiting"
      @open="(reference) => emit('open', reference)"
    />
    <VButton
      v-if="neighbours.length > NEAR"
      class="place-more"
      variant="text"
      size="inline"
      :aria-expanded="allShown"
      @click="allShown = !allShown"
    >
      {{ moreLabel }}
    </VButton>
    <p
      v-if="beside.failed && !plan"
      class="place-failure"
      role="alert"
    >
      {{ t('workItem.chain.place.loadFailed') }}
      <VButton
        variant="ghost"
        size="inline"
        :disabled="beside.loading"
        @click="retry"
      >
        {{ t('platform.actions.retry') }}
      </VButton>
    </p>
  </section>
</template>

<style scoped>
.place {
  display: grid;
  gap: var(--space-heading-content);
  min-width: 0;
}

.place-more {
  justify-self: start;
}

.place-failure {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
