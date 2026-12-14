<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import CollapsibleText from '@/shared/ui/CollapsibleText.vue'
import SemanticState from '@/shared/ui/SemanticState.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

defineProps<{
  speaker: string
  timestamp: string
  at?: string
  collapsible?: boolean
  description?: string
  result?: 'ok' | 'error' | 'received' | 'unknown'
}>()
const { t } = useI18n()
const messages = {
  ok: 'transcript.ok',
  error: 'transcript.error',
  received: 'transcript.returned',
  unknown: 'transcript.noResult',
} as const
</script>

<template>
  <span class="transcript-byline">
    <span
      v-if="result"
      v-tooltip.name="t(messages[result])"
      class="transcript-result"
    >
      <SemanticState
        dimension="transcript-result"
        variant="dot"
        :state="result"
        :label="t(messages[result])"
      />
    </span>
    <CollapsibleText
      v-if="collapsible"
      class="transcript-speaker"
      :reset-key="speaker"
      :lines="1"
      ><strong>{{ speaker }}</strong></CollapsibleText
    >
    <strong
      v-else
      class="transcript-speaker"
      >{{ speaker }}</strong
    >
    <span v-if="description">{{ description }}</span>
    <slot />
    <time
      v-if="timestamp"
      class="transcript-time"
      :datetime="at"
      >{{ timestamp }}</time
    >
  </span>
</template>

<style scoped>
.transcript-byline {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
  align-items: center;
  min-width: 0;
  color: var(--color-text-muted);
  font: var(--font-note);

  & .transcript-time {
    margin-inline-start: auto;
  }

  & .transcript-speaker {
    min-width: 0;
    color: var(--color-text);
    overflow-wrap: anywhere;
  }
}

.transcript-result {
  position: relative;
  display: inline-flex;
}
</style>
