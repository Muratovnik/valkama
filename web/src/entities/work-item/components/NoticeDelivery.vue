<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import type { NoticeReceipt } from '@/shared/api/planningModel.ts'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

defineProps<{ receipts?: NoticeReceipt[]; showUnknown?: boolean }>()
const { t, d } = useI18n()
function receiptKey(row: NoticeReceipt) {
  return JSON.stringify([row.client, row.session, row.agent, row.reference, row.state, row.at])
}
const clientName = (client: NoticeReceipt['client']) => (client === 'claude' ? 'Claude' : 'Codex')
const receivedAt = (at: string) => d(new Date(at), 'activity')
</script>

<template>
  <VDisclosure
    v-if="receipts?.length || showUnknown"
    class="notice-delivery"
  >
    <template #summary>{{ t('workItem.noticeDelivery.summary') }}</template>
    <ul
      v-if="receipts?.length"
      class="notice-delivery-records"
    >
      <li
        v-for="receipt in receipts"
        :key="receiptKey(receipt)"
      >
        {{ t(`workItem.noticeDelivery.${receipt.state}`) }} · {{ receipt.reference }} ·
        {{ clientName(receipt.client) }} · {{ receipt.session }}
        <template v-if="receipt.agent">
          · {{ t('workItem.noticeDelivery.agent', { agent: receipt.agent }) }}</template
        >
        · <time :datetime="receipt.at">{{ receivedAt(receipt.at) }}</time>
      </li>
    </ul>
    <span v-else>{{ t('workItem.noticeDelivery.unknown') }}</span>
  </VDisclosure>
</template>

<style scoped>
.notice-delivery {
  min-width: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.notice-delivery-records {
  padding-inline-start: var(--space-4);
  margin: 0;
}
</style>
