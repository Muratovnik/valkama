<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { toolName } from '@/features/session-open/toolWords.ts'
import { useAgentProgress } from '@/features/session-open/useAgentProgress.ts'

import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import WaitBlock from '@/shared/ui/wait/WaitBlock.vue'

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
/** Whether it stands at the height of its calls: while they are read, and with the first of them. */
const roomy = computed(
  () =>
    !progress.value ||
    held.value ||
    (progress.value.state === 'ready' && progress.value.tools.length > 0),
)
</script>
<template>
  <div
    v-if="enabled"
    ref="region"
    class="agent-progress"
    :class="{ 'has-calls': roomy }"
    :aria-busy="busy"
  >
    <template v-if="!progress || held">
      <WaitBlock
        form="options"
        :shown="showWait"
      />
    </template>
    <template v-else-if="progress.state === 'ready' && progress.tools.length">
      <span>{{ t('transcript.tools') }}</span>
      <span
        v-for="(tool, index) in progress.tools"
        :key="index"
      >
        <strong class="agent-tool">{{ toolName(tool.name) }}</strong><template
          v-if="tool.description"
        >
          — {{ tool.description }}</template
        >
      </span>
    </template>
    <template v-else>{{ notice }}</template>
  </div>
</template>

<style scoped>
.agent-progress {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-1);
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

/* The heading and the three calls an agent at work has nearly from its start: the first of them
   and the next move nothing under them. */
.has-calls {
  align-content: start;
  min-block-size: calc(4lh + 3 * var(--space-1));
}

.agent-tool {
  color: var(--color-text);
  font: var(--font-name);
}
</style>
