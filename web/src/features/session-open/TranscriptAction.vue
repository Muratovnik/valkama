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
  compact?: boolean
  label?: string
}>()
const { t } = useI18n()
const { open, local } = useTranscriptOpening()
const words = computed(() =>
  t('transcript.readFor', { name: props.label || props.agent || props.session }),
)
function show() {
  if (local())
    open?.({
      session_id: props.session,
      ...(props.client ? { client: props.client } : {}),
      ...(props.agent ? { agent_id: props.agent } : {}),
    })
}
</script>

<template>
  <VButton
    v-if="open && local() && session && client !== 'other'"
    v-tooltip.name="words"
    variant="ghost"
    size="inline"
    :aria-label="words"
    :icon="compact"
    @click="show"
  >
    <VIcon
      name="document"
      :size="16"
    />
    <span v-if="!compact">{{ t('transcript.read') }}</span>
  </VButton>
</template>
