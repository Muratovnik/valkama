<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { NoticeReceipt } from '@/shared/api/planningModel.ts'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = defineProps<{ receipts?: NoticeReceipt[] }>()
const { t, d } = useI18n()
const issues = computed(() =>
  props.receipts?.flatMap((receipt) => {
    const failed = receipt.state === 'queue_failed'
    if (!failed && receipt.state !== 'queue_uncertain') return []
    const action = failed ? t('workItem.noticeDelivery.share') : t('workItem.noticeDelivery.check')
    return [{ receipt, failed, action }]
  }),
)
function receiptKey(row: NoticeReceipt) {
  return JSON.stringify([row.client, row.session, row.agent, row.reference, row.state, row.at])
}
function recipient({ client, session, agent, reference }: NoticeReceipt) {
  const name = client === 'claude' ? 'Claude' : 'Codex'
  return [reference, name, session, agent && t('workItem.noticeDelivery.agent', { agent })]
    .filter(Boolean)
    .join(' · ')
}
const receivedAt = (at: string) => d(new Date(at), 'activity')
</script>

<template>
  <div
    v-if="receipts?.length"
    class="notice-delivery"
  >
    <p
      v-for="{ receipt, failed, action } in issues"
      :key="receiptKey(receipt)"
      class="notice-issue"
      role="status"
    >
      <strong :class="{ 'notice-failed': failed }">
        {{ t(`workItem.noticeDelivery.${receipt.state}`) }}
      </strong>
      · {{ recipient(receipt) }}. {{ action }}
    </p>
    <VDisclosure>
      <template #summary>{{ t('workItem.noticeDelivery.summary') }}</template>
      <ul class="notice-delivery-records">
        <li
          v-for="receipt in receipts"
          :key="receiptKey(receipt)"
        >
          {{ t(`workItem.noticeDelivery.${receipt.state}`) }} · {{ recipient(receipt) }} ·
          <time :datetime="receipt.at">{{ receivedAt(receipt.at) }}</time>
        </li>
      </ul>
    </VDisclosure>
  </div>
</template>

<style scoped>
.notice-delivery {
  min-width: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.notice-issue {
  margin: 0;
  color: var(--color-text);
}

.notice-failed {
  color: var(--color-danger);
}

.notice-delivery-records {
  padding-inline-start: var(--space-4);
  margin: 0;
}
</style>
