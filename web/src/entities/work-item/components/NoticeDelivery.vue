<script setup lang="ts">
/**
 * What is known of an entry's way to an agent's session: folded, one line per recipient. A
 * failed queue attempt and a wake the hourly limit held back stand outside the fold, since
 * they decide whether to do anything about it. A recipient nothing confirms (`unconfirmed`,
 * from `noticeRecipients.ts`) is said in the fold's own words, so it is told apart from an
 * entry meant for nobody, which shows nothing.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { NoticeRecipient } from '@/entities/work-item/utils/noticeRecipients.ts'

import type { NoticeReceipt } from '@/shared/api/planningModel.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = defineProps<{ receipts?: NoticeReceipt[]; unconfirmed?: NoticeRecipient[] }>()
const { t } = useI18n()
/** What to do about a state that stands outside the fold. */
const ACTIONS: Partial<Record<NoticeReceipt['state'], string>> = {
  queue_failed: 'share',
  queue_uncertain: 'check',
  wake_limit: 'limited',
}
const issues = computed(() =>
  props.receipts?.flatMap((receipt) => {
    const action = ACTIONS[receipt.state]
    return action ? [{ receipt, action: t(`workItem.noticeDelivery.${action}`) }] : []
  }),
)
const summary = computed(() => {
  if (!props.unconfirmed?.length) return t('workItem.noticeDelivery.summary')
  return t(`workItem.noticeDelivery.${props.receipts?.length ? 'partial' : 'unconfirmed'}`)
})
/** A holder signs its client's name in lowercase; a receipt's line beside it writes it whole. */
const signed = (name: string) => name.replace(/^c(?=laude|odex)/u, 'C')
function unconfirmedLine({ name, reference, replied, session }: NoticeRecipient) {
  const said = t(`workItem.noticeDelivery.${replied ? 'noneReplied' : 'none'}`)
  return [said, reference, signed(name), session].filter(Boolean).join(' · ')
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
const receivedAt = useMoment()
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
          v-for="silent in unconfirmed"
          :key="`${silent.reference} ${silent.session}`"
        >
          {{ unconfirmedLine(silent) }}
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
