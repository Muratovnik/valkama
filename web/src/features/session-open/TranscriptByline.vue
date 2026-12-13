<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import SemanticState from '@/shared/ui/SemanticState.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

defineProps<{
  speaker: string
  timestamp: string
  at?: string
  pair?: string
  result?: 'ok' | 'error' | 'received' | 'unknown'
}>()
const { t } = useI18n()
</script>

<template>
  <span class="transcript-byline">
    <span
      v-if="result"
      v-tooltip.name="t(`transcript.${result}`)"
      class="transcript-result"
    >
      <SemanticState
        dimension="transcript-result"
        variant="dot"
        :state="result"
        :label="t(`transcript.${result}`)"
      />
    </span>
    <strong class="transcript-speaker">{{ speaker }}</strong>
    <slot />
    <span v-if="pair">#{{ pair }}</span>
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
  display: inline-flex;
}
</style>
