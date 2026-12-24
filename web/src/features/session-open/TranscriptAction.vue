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
}>()
const { t } = useI18n()
const { open, available } = useTranscriptOpening()
const canRead = computed(() => available(props.session, props.client))
const words = computed(() =>
  t('transcript.readFor', { name: props.label || props.agent || props.session }),
)
function show() {
  if (canRead.value)
    open?.({
      session_id: props.session,
      ...(props.client ? { client: props.client } : {}),
      ...(props.agent ? { agent_id: props.agent } : {}),
    })
}
</script>

<template>
  <VButton
    v-if="canRead"
    v-tooltip.name="words"
    size="inline"
    variant="ghost"
    :aria-label="words"
    icon
    @click="show"
  >
    <VIcon
      name="message-square"
      :size="16"
    />
  </VButton>
</template>
