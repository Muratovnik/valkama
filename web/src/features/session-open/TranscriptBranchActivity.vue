<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useAgentProgress } from '@/features/session-open/useAgentProgress.ts'

import type { TranscriptChild } from '@/shared/api/sessionTranscriptApi.ts'

const props = defineProps<{ active: boolean; child: TranscriptChild }>()
const { t } = useI18n()
const region = useTemplateRef<HTMLElement>('region')
const { enabled, progress } = useAgentProgress(
  region,
  () => props.child.target,
  () => props.active,
  () => Boolean(props.child.ended_at),
)
const latest = computed(() => progress.value?.tools.at(-1))
</script>

<template>
  <span
    v-if="enabled"
    ref="region"
    class="branch-activity"
  >
    <template v-if="latest">
      <span class="branch-tool">{{ t('transcript.lastTool', { name: latest.name }) }}</span>
      <template v-if="latest.description"> · {{ latest.description }}</template>
    </template>
    <template v-else-if="progress">{{ t('transcript.noProgress') }}</template>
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
