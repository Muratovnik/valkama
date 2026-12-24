<script setup lang="ts">
/**
 * The first task of the chain that something keeps, in the server's order of work, and what
 * keeps it: every open item it waits for, with who is at work on that one, then what else the
 * server says. The items are the links every text of the card writes them as.
 *
 * `data-part` names the task (`step`), each item it waits for (`blocker`) and each other reason.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { chainWaits } from '@/widgets/work-item-inspector/utils/chainWaits.ts'
import type { Block } from '@/widgets/work-item-inspector/utils/chainWaits.ts'

import { vWorkItemTitle } from '@/entities/work-item/components/workItemTitle.ts'

import type { WorkItemChain } from '@/shared/api/planningChainApi.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'
import RichText from '@/shared/ui/RichText.vue'

const props = defineProps<{ chain: WorkItemChain }>()
const { t } = useI18n()
const { holderName } = useSessionNames()

const nextWait = computed(() => chainWaits(props.chain).at(0) ?? null)

function holder({ member }: Block) {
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
    <p
      class="chain-blockers-line"
      data-part="step"
    >
      <span class="chain-blockers-label">{{ `${t('workItem.chain.blockers.first')} ` }}</span>
      <RichText
        :source="nextWait.item.reference"
        inline
      />
      · <span v-work-item-title="nextWait.item.title" />
    </p>
    <p
      v-for="block in nextWait.blockers"
      :key="block.reference"
      class="chain-blockers-line"
      data-part="blocker"
    >
      <span class="chain-blockers-label">{{ `${t('workItem.chain.blockers.waits')} ` }}</span>
      <RichText
        :source="block.reference"
        inline
      />
      <template v-if="block.title"> · <span v-work-item-title="block.title" /> </template>
      · <span class="chain-blockers-label">{{ holder(block) }}</span>
    </p>
    <p
      v-for="reason in nextWait.reasons"
      :key="reason"
      class="chain-blockers-line"
      data-part="reason"
    >
      {{ t(`workItem.withheld.${reason}`) }}
    </p>
  </div>
</template>

<style scoped>
.chain-blockers {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  color: var(--color-text);
  font: var(--font-line);
  overflow-wrap: anywhere;
}

.chain-blockers-line {
  margin: 0;
}

.chain-blockers-label {
  color: var(--color-text-muted);
}
</style>
