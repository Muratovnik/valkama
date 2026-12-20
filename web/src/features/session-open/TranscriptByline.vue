<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import CollapsibleText from '@/shared/ui/CollapsibleText.vue'
import LineEnd from '@/shared/ui/LineEnd.vue'
import SemanticState from '@/shared/ui/SemanticState.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const props = defineProps<{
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
const variant = computed(() => (props.result === 'error' ? 'inline' : 'dot'))
const hint = computed(() =>
  props.result && props.result !== 'error' ? t(messages[props.result]) : '',
)
</script>

<template>
  <span
    class="transcript-byline"
    :class="{ 'long-name': collapsible }"
  >
    <span class="transcript-title">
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
  font: var(--font-note);

  /* The sign travels with the name, including when a long name opens. Only
     the description, child action and time can move to a line of their own. */
  & .transcript-title {
    display: flex;
    gap: var(--space-2);
    align-items: first baseline;
    min-width: 0;
  }

  &.long-name {
    align-items: first baseline;

    & .transcript-title {
      flex: 1 1 24ch;
    }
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
