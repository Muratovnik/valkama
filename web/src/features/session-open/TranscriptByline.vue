<script setup lang="ts">
/**
 * Who or what a row of the conversation is: a speaker, or a call with its number, its
 * outcome and its time. A call is a line of the log, so its name, marked
 * `data-transcript-call`, has the weight of the words around it, and a speaker's is strong.
 * An outcome the reader may have to act on stands in words. One that went as expected is a
 * dot with its words in a hint.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import LineEnd from '@/shared/ui/LineEnd.vue'
import SemanticState from '@/shared/ui/SemanticState.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const props = defineProps<{
  speaker: string
  timestamp: string
  at?: string
  callNumber?: number
  description?: string
  result?: 'ok' | 'error' | 'received' | 'waiting' | 'unknown'
}>()
const { t } = useI18n()
const messages = {
  ok: 'transcript.ok',
  error: 'transcript.error',
  received: 'transcript.returned',
  waiting: 'transcript.waiting',
  unknown: 'transcript.noResult',
} as const
const variant = computed(() =>
  props.result === 'ok' || props.result === 'received' ? 'dot' : 'inline',
)
const hint = computed(() => {
  if (props.result === 'unknown') return t('transcript.noResultHint')
  return props.result && variant.value === 'dot' ? t(messages[props.result]) : ''
})
</script>

<template>
  <span class="transcript-byline">
    <span
      v-if="speaker || result"
      class="transcript-title"
    >
      <LineEnd
        v-if="result"
        v-tooltip.name="hint"
        class="transcript-result"
      >
        <SemanticState
          dimension="transcript-result"
          :variant="variant"
          :state="result"
          :label="t(messages[result])"
        />
      </LineEnd>
      <template v-if="callNumber">
        <span
          class="transcript-speaker"
          data-transcript-call
          >{{ speaker }}</span
        >
        <span>#{{ callNumber }}</span>
      </template>
      <strong
        v-else
        class="transcript-speaker"
        >{{ speaker }}</strong
      >
    </span>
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
  font: var(--font-detail);

  /* The sign travels with the name, including when a long name opens. Only
     the description, child action and time can move to a line of their own. */
  & .transcript-title {
    display: flex;
    gap: var(--space-2);
    align-items: first baseline;
    min-width: 0;
  }

  & .transcript-speaker {
    min-width: 0;
    color: var(--color-text);
    overflow-wrap: anywhere;
  }
}

.transcript-result {
  position: relative;
}
</style>
