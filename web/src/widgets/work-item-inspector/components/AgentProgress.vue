<script setup lang="ts">
import { computed, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useDocumentVisibility, useElementVisibility } from '@vueuse/core'

import { agentProgress } from '@/shared/api/sessionTranscriptApi.ts'
import { useSettingsStore } from '@/shared/stores/settingsStore.ts'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'

const props = defineProps<{ agent: string; session: string; client?: string | null }>()
const { t } = useI18n()
const settings = useSettingsStore()
const region = useTemplateRef<HTMLElement>('region')
const inView = useElementVisibility(region)
const visibility = useDocumentVisibility()
const enabled = computed(() => settings.settings.agentProgress)
const active = computed(() => enabled.value && inView.value && visibility.value === 'visible')
const progress = shallowRef<Awaited<ReturnType<typeof agentProgress>> | null>(null)
const { shown, held } = useLoadingPresence(() => active.value && !progress.value)
const busy = computed(() => (active.value && held.value) || undefined)
const showWait = computed(() => active.value && shown.value)
const waitWord = computed(() => (showWait.value ? t('platform.states.loading') : ''))
const notice = computed(() =>
  t(progress.value?.state === 'unrecognized' ? 'transcript.unrecognized' : 'transcript.noProgress'),
)
const target = computed(() => ({
  session_id: props.session,
  agent_id: props.agent,
  ...(props.client ? { client: props.client } : {}),
}))

watch(
  [target, enabled, active],
  ([child, allowed, reading], [previous], onCleanup) => {
    if (!allowed || child !== previous) progress.value = null
    if (!reading) return
    const request = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    onCleanup(() => {
      request.abort()
      clearTimeout(timer)
    })
    async function read() {
      try {
        const answer = await agentProgress(child, request.signal)
        if (!request.signal.aborted) progress.value = answer
      } catch {
        if (!request.signal.aborted) progress.value = { state: 'unavailable', tools: [] }
      }
      if (!request.signal.aborted) timer = setTimeout(() => void read(), 10_000)
    }
    void read()
  },
  { immediate: true },
)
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
