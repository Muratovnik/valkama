<script setup lang="ts">
import { ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { transcriptDetail } from '@/shared/api/sessionTranscriptApi.ts'
import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{
  label: string
  target: TranscriptTarget
  token: string
  clipped?: boolean
}>()
const { t } = useI18n()
const detail = shallowRef<Awaited<ReturnType<typeof transcriptDetail>> | null>(null)
const failed = ref(false)
const retry = ref(0)
watch(
  [retry, () => props.token],
  async ([, token], _, cleanup) => {
    detail.value = null
    failed.value = false
    const controller = new AbortController()
    cleanup(() => controller.abort())
    try {
      const result = await transcriptDetail(props.target, token, controller.signal)
      if (!controller.signal.aborted) detail.value = result
    } catch {
      if (!controller.signal.aborted) failed.value = true
    }
  },
  { immediate: true },
)
</script>
<template>
  <div class="transcript-detail">
    <pre
      v-if="detail"
      class="transcript-output"
      role="region"
      tabindex="0"
      :aria-label="label"
      >{{ detail.text }}</pre>
    <small v-if="clipped || detail?.truncated">{{ t('transcript.clipped') }}</small>
    <p
      v-if="failed"
      role="status"
    >
      {{ t('transcript.detailFailed') }}
    </p>
    <VButton
      v-if="failed"
      variant="text"
      size="inline"
      @click="retry++"
      >{{ t('transcript.retry') }}</VButton
    >
    <small
      v-else-if="!detail"
      role="status"
      >{{ t('transcript.reading') }}</small
    >
  </div>
</template>
<style scoped>
.transcript-detail {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-1);
  justify-items: start;
}

.transcript-output {
  width: 100%;
  max-height: min(18lh, 38dvh);
  padding: var(--space-3);
  margin: 0;
  font: var(--font-note);
  font-family: var(--font-family-mono);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  background: var(--color-surface-recess);
  overflow: auto;
  border-radius: var(--radius-control);
  scrollbar-gutter: stable;
}
</style>
