<script setup lang="ts">
/** Each row follows one stored direction. Direct links never add members to the scope. */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { isSymmetricLink } from '@/entities/work-item/utils/linkDirection.ts'

import type { WorkItemChain } from '@/shared/api/planningChainApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = defineProps<{
  expanded: boolean | undefined
  item: WorkItem
  chain?: WorkItemChain | null
}>()
const emit = defineEmits<{ expand: [open: boolean]; open: [reference: string] }>()
const { t } = useI18n()
type Kind = WorkItem['links'][number]['kind'] | 'parent'

function label(kind: Kind) {
  return kind === 'parent' ? t('workItem.chain.contains') : t(`workItem.relation.${kind}.outgoing`)
}
function arrow(kind: Kind) {
  return kind !== 'parent' && isSymmetricLink(kind) ? '↔' : '→'
}

const rows = computed(() => {
  const { item, chain } = props
  const root = item.reference
  const refs = new Map([[item.work_item_id, root]])
  const edges = new Map<string, { from: string; kind: Kind; to: string }>()
  function add(from: string | undefined, kind: Kind, to: string | undefined) {
    if (!from || !to) return
    const key =
      kind !== 'parent' && isSymmetricLink(kind) ? [from, to].sort().join(kind) : from + kind + to
    edges.set(key, { from, kind, to })
  }
  if (item.parent) add(item.parent, 'parent', root)
  for (const link of item.links) {
    refs.set(link.work_item_id, link.reference)
    if (link.direction === 'incoming') add(link.reference, link.kind, root)
    else add(root, link.kind, link.reference)
  }
  for (const member of chain?.members ?? []) {
    refs.set(member.work_item_id, member.reference)
    if (member.parent_reference) add(member.parent_reference, 'parent', member.reference)
  }
  for (const edge of chain?.edges ?? []) {
    add(edge.reference ?? refs.get(edge.from), edge.kind, refs.get(edge.to))
  }
  return [...edges.values()]
})

const open = computed(() => props.expanded ?? Boolean(props.chain?.total && rows.value.length <= 6))
</script>

<template>
  <VDisclosure
    v-if="rows.length"
    heading="h3"
    :open="open"
    @update:open="emit('expand', $event)"
  >
    <template #summary>{{ t('workItem.chain.diagram') }} · {{ rows.length }}</template>
    <ul
      v-if="open"
      class="edge-list"
      :aria-label="t('workItem.chain.diagram')"
    >
      <li
        v-for="{ from, kind, to } in rows"
        :key="from + kind + to"
        class="edge"
      >
        <template
          v-for="(reference, index) in [from, to]"
          :key="index"
        >
          <span
            v-if="index"
            class="edge-kind"
          >
            {{ label(kind) }}
            <span aria-hidden="true">{{ arrow(kind) }}</span>
          </span>
          <strong v-if="reference === item.reference">{{ reference }}</strong>
          <VButton
            v-else
            variant="ghost"
            size="inline"
            :data-open-reference="reference"
            @click="emit('open', reference)"
            >{{ reference }}</VButton
          >
        </template>
      </li>
    </ul>
  </VDisclosure>
</template>

<style scoped>
.edge-list {
  display: grid;
  gap: var(--space-1);
  padding: 0;
  margin: 0;
  list-style: none;
}

.edge {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr) minmax(0, 1fr);
  gap: var(--space-1);
  place-items: center center;
  font: var(--font-line);
  overflow-wrap: anywhere;
}

.edge-kind {
  color: var(--color-text-muted);
  font: var(--font-detail);
  text-align: center;
}
</style>
