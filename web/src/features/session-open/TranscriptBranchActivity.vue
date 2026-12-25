<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { toolName } from '@/features/session-open/toolWords.ts'
import { useAgentProgress } from '@/features/session-open/useAgentProgress.ts'

import type { TranscriptChild } from '@/shared/api/sessionTranscriptApi.ts'

const props = defineProps<{ active: boolean; child: TranscriptChild }>()
const { t } = useI18n()
const region = useTemplateRef<HTMLElement>('region')
// The service requires both sessions to be live. When either ends, keep
// the last call already read for this branch until its row closes.
const readable = computed(() => props.active && !props.child.ended_at)
const { enabled, progress, notice } = useAgentProgress(
  region,
  () => props.child.target,
  () => readable.value,
)
const latest = computed(() => progress.value?.state === 'ready' && progress.value.tools.at(-1))
/** The call as the conversation's own rows name one. */
const called = computed(() => (latest.value ? toolName(latest.value.name) : ''))
</script>

<template>
  <span
    v-if="enabled && (readable || latest)"
    ref="region"
    class="branch-activity"
  >
    <template v-if="latest">
      <span class="branch-tool">{{ t('transcript.lastTool', { name: called }) }}</span>
      <template v-if="latest.description"> · {{ latest.description }}</template>
    </template>
    <template v-else-if="progress">{{ notice }}</template>
  </span>
</template>

<style scoped>
.branch-activity {
  flex-basis: 100%;
  min-width: 0;
  color: var(--color-text);
  overflow-wrap: anywhere;
}

.branch-tool {
  color: var(--color-text-muted);
}
</style>
