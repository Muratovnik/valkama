<script setup lang="ts">
/** A call's input or its output, read when its call is opened: a part of the call's frame. */
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { commandParts, isCommand } from '@/features/session-open/commandParts.ts'

import { transcriptDetail } from '@/shared/api/sessionTranscriptApi.ts'
import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { useCopyNote } from '@/shared/lib/copyNote.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import WaitPlace from '@/shared/ui/wait/WaitPlace.vue'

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
const prompted = computed(() => props.input && isCommand(props.command))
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
    <WaitPlace :waiting="!detail && !failed">
      <pre
        v-if="detail"
        class="transcript-output"
        role="region"
        tabindex="0"
        :aria-label="label"
      ><span
        v-if="prompted"
        class="transcript-prompt"
        aria-hidden="true"
      >$ </span><span
        v-for="(part, index) in parts"
        :key="index"
        :data-syntax="part.kind"
      >{{ part.text }}</span></pre>
      <VButton
        v-if="detail"
        v-tooltip.name="note || copyLabel"
        class="transcript-copy"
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
      <small
        v-if="clipped || detail?.truncated"
        class="transcript-aside"
        >{{ t('transcript.clipped') }}</small
      >
    </WaitPlace>
    <p
      v-if="failed"
      class="transcript-aside"
      role="status"
    >
      {{ t('transcript.detailFailed') }}
    </p>
    <VButton
      v-if="failed"
      class="transcript-aside"
      variant="text"
      size="inline"
      @click="retry++"
      >{{ t('transcript.retry') }}</VButton
    >
  </div>
</template>
<style scoped>
.transcript-detail {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: start;
  min-height: var(--size-control-target);
  font: var(--font-detail);
}

.transcript-prompt {
  color: var(--color-text-muted);
  user-select: none;
}

.transcript-copy {
  margin: var(--space-1);
}

.transcript-aside {
  grid-column: 1 / -1;
  justify-self: start;
  padding: 0 var(--space-3) var(--space-2);
  margin: 0;
  color: var(--color-text-muted);

  &:first-child {
    padding-block-start: var(--space-2);
  }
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
  min-width: 0;
  max-height: min(16lh, 38dvh);
  padding: var(--space-2) var(--space-3);
  margin: 0;
  font: var(--font-code);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  overflow: auto;
}
</style>
