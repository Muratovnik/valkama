<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'
import { openBlocks } from '@/entities/work-item/utils/waiting.ts'

import type { ChainMember, WorkItemChain } from '@/shared/api/planningChainApi.ts'
import { holderName } from '@/shared/lib/actor.ts'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{ chain: WorkItemChain }>()
const emit = defineEmits<{ open: [reference: string] }>()
const { t } = useI18n()

type Block = { reference: string; member?: ChainMember; title?: string }

/** Read in the server's work order. A holding lease alone describes ongoing work. */
const nextWait = computed(() => {
  const { members, edges, root } = props.chain
  const byId = new Map(members.map((item) => [item.work_item_id, item]))
  const byRef = new Map(members.map((item) => [item.reference, item]))
  const incoming = new Map<string, Block[]>()
  for (const link of openBlocks(edges, members)) {
    const list = incoming.get(link.to) ?? []
    const member = byId.get(link.from)
    list.push({ reference: link.reference, member, title: link.title ?? member?.title })
    incoming.set(link.to, list)
  }
  function addAncestors(item: ChainMember, blockers: Map<string, Block>) {
    const visited = new Set<string>()
    let parent = item.parent_reference
    while (parent && !visited.has(parent)) {
      visited.add(parent)
      const above = parent === root.reference ? root : byRef.get(parent)
      if (!above) break
      for (const one of incoming.get(above.work_item_id) ?? []) blockers.set(one.reference, one)
      parent = byRef.get(parent)?.parent_reference ?? null
    }
  }
  for (const item of members) {
    if (!item.open || item.kind === 'goal' || item.kind === 'stage') continue
    const reasons = (item.withheld ?? []).filter(
      (code) => code !== 'not_ready' && code !== 'goal_or_stage',
    )
    const direct = incoming.get(item.work_item_id) ?? []
    if (!direct.length && !reasons.some((code) => code !== 'held' && code !== 'queue_off')) continue
    const blockers = new Map(direct.map((one) => [one.reference, one]))
    if (reasons.includes('ancestor_waits')) {
      addAncestors(item, blockers)
    }
    return {
      item,
      blockers: [...blockers.values()],
      reasons: reasons.filter((code) => code !== 'waits' || !direct.length),
    }
  }
  return null
})

function holder(block: Block) {
  const member = block.member
  if (member?.claim_ref && member.claim_state === 'live') return holderName(member.claim_ref)
  if (member && !member.claim_ref) return t('workItem.chain.blockers.unclaimed')
  return t('workItem.chain.blockers.unknown')
}
</script>

<template>
  <div
    v-if="nextWait || chain.recent.created || chain.recent.closed"
    class="chain-blockers"
  >
    <div v-if="nextWait">
      {{ t('workItem.chain.blockers.first') }}
      <VButton
        variant="ghost"
        size="inline"
        @click="emit('open', nextWait.item.reference)"
        >{{ nextWait.item.reference }}</VButton
      >
      · <span v-work-item-title="nextWait.item.title" />
    </div>
    <ul
      v-if="nextWait"
      class="chain-blockers-list"
    >
      <li
        v-for="block in nextWait.blockers"
        :key="block.reference"
      >
        <VButton
          variant="ghost"
          size="inline"
          @click="emit('open', block.reference)"
          >{{ block.reference }}</VButton
        >
        <template v-if="block.title"> · <span v-work-item-title="block.title" /> </template>
        · {{ holder(block) }}
      </li>
      <li
        v-for="reason in nextWait.reasons"
        :key="reason"
      >
        {{ t(`workItem.withheld.${reason}`) }}
      </li>
    </ul>
    <p
      v-if="chain.recent.created || chain.recent.closed"
      class="chain-change"
    >
      {{ t('workItem.chain.blockers.change', chain.recent) }}
    </p>
  </div>
</template>

<style scoped>
.chain-blockers {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
  overflow-wrap: anywhere;
}

.chain-blockers-list {
  padding-inline-start: var(--space-4);
  margin: 0;
}

.chain-change {
  margin: 0;
  color: var(--color-text-muted);
}
</style>
