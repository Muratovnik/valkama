<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { commandParts } from '@/features/session-open/commandParts.ts'

import { transcriptDetail } from '@/shared/api/sessionTranscriptApi.ts'
import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { useCopyNote } from '@/shared/lib/copyNote.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  label: string
  target: TranscriptTarget
  token: string
  clipped?: boolean
  command?: string
  input?: boolean
}>()
const { t } = useI18n()
const detail = shallowRef<Awaited<ReturnType<typeof transcriptDetail>> | null>(null)
const parts = computed(() =>
  commandParts(detail.value?.text ?? '', props.input ? props.command : undefined),
)
const { copy, clear, failed: copyFailed, note } = useCopyNote()
const copyLabel = computed(() => t(props.input ? 'transcript.copyInput' : 'transcript.copyOutput'))
const icon = computed(() => {
  if (!note.value) return 'copy'
  return copyFailed.value ? 'alert' : 'check'
})
function copyVisible() {
  if (detail.value)
    void copy(detail.value.text, t('transcript.copiedText'), t('transcript.copyTextFailed'))
}
onBeforeUnmount(clear)
const failed = ref(false)
const retry = ref(0)
watch(
  [retry, () => props.token],
  async ([, token], _, cleanup) => {
    clear()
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
    ><span
        v-for="(part, index) in parts"
        :key="index"
        :data-syntax="part.kind"
      >{{ part.text }}</span></pre>
    <div
      v-if="detail"
      class="transcript-source-label"
    >
      <strong>{{ label }}</strong>
      <VButton
        v-tooltip.name="note || copyLabel"
        size="compact"
        variant="ghost"
        :aria-label="copyLabel"
        icon
        @click="copyVisible"
      >
        <VIcon
          :name="icon"
          :size="16"
        />
        <span
          class="visually-hidden"
          role="status"
          >{{ note }}</span
        >
      </VButton>
    </div>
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

.transcript-source-label {
  display: flex;
  grid-row: 1;
  gap: var(--space-2);
  align-items: center;
  font: var(--font-detail);
}

[data-syntax='option'] {
  color: var(--color-command-option);
}

[data-syntax='string'] {
  color: var(--color-command-string);
}

[data-syntax='operator'] {
  color: var(--color-command-operator);
  font-weight: 600;
}

[data-syntax='comment'] {
  color: var(--color-text-muted);
}

@media (forced-colors: active) {
  [data-syntax='option'] {
    text-decoration: underline;
  }

  [data-syntax='string'] {
    font-style: italic;
  }
}

.transcript-output {
  position: relative;
  width: 100%;
  max-height: min(18lh, 38dvh);
  padding: var(--space-3);
  margin: 0;
  font: var(--font-code);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  background: var(--color-surface-recess);
  overflow: auto;
  border-radius: var(--radius-control);
  scrollbar-gutter: stable;
}
</style>
