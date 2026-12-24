<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { chainWaits } from '@/widgets/work-item-inspector/utils/chainWaits.ts'
import type { Block } from '@/widgets/work-item-inspector/utils/chainWaits.ts'

import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'

import type { WorkItemChain } from '@/shared/api/planningChainApi.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{ chain: WorkItemChain }>()
const emit = defineEmits<{ open: [reference: string] }>()
const { t } = useI18n()
const { holderName } = useSessionNames()

/** The first step that waits, in the server's work order. */
const nextWait = computed(() => chainWaits(props.chain).at(0) ?? null)

function holder(block: Block) {
  const member = block.member
  if (member?.claim_ref && member.claim_state === 'live') return holderName(member.claim_ref)
  if (member && !member.claim_ref) return t('workItem.chain.blockers.unclaimed')
  return t('workItem.chain.blockers.unknown')
}
</script>

<template>
  <div
    v-if="nextWait"
    class="chain-blockers"
  >
    <div>
      {{ t('workItem.chain.blockers.first') }}
      <VButton
        variant="ghost"
        size="inline"
        @click="emit('open', nextWait.item.reference)"
        >{{ nextWait.item.reference }}</VButton
      >
      · <span v-work-item-title="nextWait.item.title" />
    </div>
    <ul class="chain-blockers-list">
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
  </div>
</template>

<style scoped>
.chain-blockers {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
  font: var(--font-line);
  overflow-wrap: anywhere;
}

.chain-blockers-list {
  padding-inline-start: var(--space-4);
  margin: 0;
}
</style>
