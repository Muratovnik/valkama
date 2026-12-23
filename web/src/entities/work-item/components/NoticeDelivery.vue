<script setup lang="ts">
/**
 * What is known of an entry's way to an agent's session: folded, one line per recipient. A
 * failed queue attempt stands outside the fold, since the person has something to do about
 * it. A recipient nothing confirms (`unconfirmed`, from `noticeRecipients.ts`) is said in the
 * fold's own words, so it is told apart from an entry meant for nobody, which shows nothing.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { NoticeRecipient } from '@/entities/work-item/utils/noticeRecipients.ts'

import type { NoticeReceipt } from '@/shared/api/planningModel.ts'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = defineProps<{ receipts?: NoticeReceipt[]; unconfirmed?: NoticeRecipient[] }>()
const { t, d } = useI18n()
const issues = computed(() =>
  props.receipts?.flatMap((receipt) => {
    const failed = receipt.state === 'queue_failed'
    if (!failed && receipt.state !== 'queue_uncertain') return []
    const action = failed ? t('workItem.noticeDelivery.share') : t('workItem.noticeDelivery.check')
    return [{ receipt, action }]
  }),
)
const summary = computed(() => {
  if (!props.unconfirmed?.length) return t('workItem.noticeDelivery.summary')
  return t(`workItem.noticeDelivery.${props.receipts?.length ? 'partial' : 'unconfirmed'}`)
})
function unconfirmedLine({ name, reference, replied, session }: NoticeRecipient) {
  const said = t(`workItem.noticeDelivery.${replied ? 'noneReplied' : 'none'}`)
  return [said, reference, name, session].filter(Boolean).join(' · ')
}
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
    v-if="receipts?.length || unconfirmed?.length"
    class="notice-delivery"
  >
    <p
      v-for="{ receipt, action } in issues"
      :key="receiptKey(receipt)"
      class="notice-issue"
      role="status"
    >
      <strong>
        {{ t(`workItem.noticeDelivery.${receipt.state}`) }}
      </strong>
      · {{ recipient(receipt) }}. {{ action }}
    </p>
    <VDisclosure>
      <template #summary>{{ summary }}</template>
      <ul class="notice-delivery-records">
        <li
          v-for="receipt in receipts"
          :key="receiptKey(receipt)"
        >
          {{ t(`workItem.noticeDelivery.${receipt.state}`) }} · {{ recipient(receipt) }} ·
          <time :datetime="receipt.at">{{ receivedAt(receipt.at) }}</time>
        </li>
        <li
          v-for="recipient in unconfirmed"
          :key="`${recipient.reference} ${recipient.session}`"
        >
          {{ unconfirmedLine(recipient) }}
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

.notice-delivery-records {
  padding-inline-start: var(--space-4);
  margin: 0;
}
</style>
