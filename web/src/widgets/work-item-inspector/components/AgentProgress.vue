<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useAgentProgress } from '@/features/session-open/useAgentProgress.ts'

import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'

const props = defineProps<{ agent: string; session: string; client?: string | null }>()
const { t } = useI18n()
const region = useTemplateRef<HTMLElement>('region')
const { active, enabled, notice, progress } = useAgentProgress(region, () => ({
  session_id: props.session,
  agent_id: props.agent,
  ...(props.client ? { client: props.client } : {}),
}))
const { shown, held } = useLoadingPresence(() => active.value && !progress.value)
const busy = computed(() => (active.value && held.value) || undefined)
const showWait = computed(() => active.value && shown.value)
const waitWord = computed(() => (showWait.value ? t('platform.states.loading') : ''))
</script>
<template>
  <div
    v-if="enabled"
    ref="region"
    class="agent-progress"
    :aria-busy="busy"
  >
    <template v-if="!progress || held">
      <span class="agent-wait">{{ waitWord }}</span>
      <span
        class="agent-wait"
        aria-hidden="true"
        :class="{ 'reading-cell reading-placeholder': showWait }"
      />
    </template>
    <template v-else-if="progress.state === 'ready' && progress.tools.length">
      <span>{{ t('transcript.tools') }}</span>
      <span
        v-for="(tool, index) in progress.tools"
        :key="index"
      >
        <strong class="agent-tool">{{ tool.name }}</strong><template v-if="tool.description">
          — {{ tool.description }}</template
        >
      </span>
    </template>
    <template v-else>{{ notice }}</template>
  </div>
</template>

<style scoped src="@/widgets/work-item-inspector/components/agentLoading.css"></style>

<style scoped>
.agent-progress {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-1);
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.agent-wait {
  min-block-size: 1lh;
}

.agent-tool {
  color: var(--color-text);
  font: var(--font-field-label);
}
</style>
