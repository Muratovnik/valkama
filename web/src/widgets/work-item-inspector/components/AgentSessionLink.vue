<script setup lang="ts">
import TranscriptAction from '@/features/session-open/TranscriptAction.vue'

import SessionCopy from '@/shared/ui/SessionCopy.vue'

defineProps<{ heading: string; session: string; shortId: string; client?: string | null }>()
</script>

<template>
  <div class="agent-session">
    <span class="agent-session-name">{{ heading }}</span>
    <TranscriptAction
      class="agent-group-id"
      :session="session"
      :client="client"
      :short-id="shortId"
    />
    <SessionCopy :session="session" />
  </div>
</template>

<style scoped>
.agent-session {
  display: flex;
  gap: var(--space-half);
  align-items: center;
  min-width: 0;
}

.agent-session-name {
  flex: none;
  color: var(--color-text);
  font: var(--font-field-label);
}

.agent-group-id {
  flex-shrink: 1;
  min-width: 0;
  color: var(--color-text-tertiary);
  font-family: var(--font-family-mono);
  font-size: var(--font-size-dense);
  overflow-wrap: anywhere;
  white-space: normal;
}
</style>
