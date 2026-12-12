<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useTranscriptOpening } from '@/shared/lib/sessionReading.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  session: string
  agent?: string | null
  client?: string | null
  label?: string
  shortId?: string
}>()
const { t } = useI18n()
const { open, available } = useTranscriptOpening()
const weight = computed(() => (props.shortId ? 'text' : 'ghost'))
const words = computed(() =>
  t('transcript.readFor', { name: props.label || props.agent || props.session }),
)
function show() {
  if (available(props.session, props.client))
    open?.({
      session_id: props.session,
      ...(props.client ? { client: props.client } : {}),
      ...(props.agent ? { agent_id: props.agent } : {}),
    })
}
</script>

<template>
  <VButton
    v-if="available(session, client)"
    v-tooltip.name="words"
    size="inline"
    :variant="weight"
    :aria-label="words"
    :icon="!shortId"
    @click="show"
  >
    <VIcon
      name="message-square"
      :size="16"
    />
    <span
      v-if="shortId"
      class="transcript-id"
      >{{ shortId }}</span
    >
  </VButton>
  <span
    v-else-if="shortId"
    v-tooltip.detail="agent || session"
    >{{ shortId }}</span
  >
</template>

<style scoped>
.transcript-id {
  color: var(--color-accent);
  font-family: var(--font-family-mono);
  overflow-wrap: anywhere;
}
</style>
