<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { transcriptDetail } from '@/shared/api/sessionTranscriptApi.ts'
import type { TranscriptEntry, TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import RichText from '@/shared/ui/RichText.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{ entry: TranscriptEntry; target: TranscriptTarget; toolName?: string }>()
const emit = defineEmits<{ child: [target: TranscriptTarget, trigger: HTMLElement] }>()
const { t, d } = useI18n()
const opened = ref(false)
const detail = shallowRef<Awaited<ReturnType<typeof transcriptDetail>> | null>(null)
const failed = ref(false)
const retry = ref(0)
const userMessage = computed(() => props.entry.kind === 'user')
const toolMessage = computed(() => props.entry.kind === 'tool' || props.entry.kind === 'result')
const pair = computed(() => props.entry.pair_id?.slice(0, 8))
const timestamp = computed(() => {
  const value = new Date(props.entry.at ?? '')
  return Number.isNaN(value.valueOf()) ? '' : d(value, 'activity')
})
watch([opened, retry, () => props.entry.detail_token], async ([show, , token], _, cleanup) => {
  detail.value = null
  failed.value = false
  if (!show || !token) return
  const controller = new AbortController()
  cleanup(() => controller.abort())
  try {
    const result = await transcriptDetail(props.target, token, controller.signal)
    if (!controller.signal.aborted) detail.value = result
  } catch {
    if (!controller.signal.aborted) failed.value = true
  }
})
function openChild(event: MouseEvent) {
  if (props.entry.child && event.currentTarget instanceof HTMLElement)
    emit('child', props.entry.child, event.currentTarget)
}
</script>
<template>
  <li
    class="transcript-row"
    :class="{
      'user-message': userMessage,
      'tool-message': toolMessage,
    }"
  >
    <div class="transcript-byline">
      <strong class="transcript-speaker"
        >{{ entry.name || t(`transcript.${entry.kind}`)
        }}<template v-if="toolName"> · {{ toolName }}</template></strong
      >
      <VButton
        v-if="entry.child"
        v-tooltip.name="t('transcript.child')"
        variant="ghost"
        size="inline"
        :aria-label="t('transcript.child')"
        icon
        @click="openChild"
      >
        <VIcon
          name="message-square"
          :size="16"
        />
      </VButton>
      <span v-if="pair">#{{ pair }}</span>
      <span v-if="entry.status">{{ t(`transcript.${entry.status}`) }}</span>
      <time
        v-if="timestamp"
        class="transcript-time"
        :datetime="entry.at"
        >{{ timestamp }}</time
      >
    </div>
    <RichText
      v-if="
        entry.text &&
        (entry.kind === 'user' || entry.kind === 'assistant' || entry.kind === 'subagent')
      "
      class="transcript-text"
      :source="entry.text"
    />
    <small v-if="entry.truncated">{{ t('transcript.clipped') }}</small>
    <VDisclosure
      v-if="entry.detail_token"
      v-model:open="opened"
    >
      <template #summary>{{ t('transcript.output') }}</template>
      <template v-if="opened">
        <pre
          v-if="detail"
          class="transcript-output"
          >{{ detail.text }}</pre>
        <small v-if="detail?.truncated">{{ t('transcript.clipped') }}</small>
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
          >{{ t('transcript.loading') }}</small
        >
      </template>
    </VDisclosure>
  </li>
</template>
<style scoped>
.transcript-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-2);
  min-width: 0;
  padding-block: var(--space-2);
  overflow-wrap: anywhere;

  &.user-message {
    padding: var(--space-3);
    background: var(--color-surface-sheet);
    border-radius: var(--radius-card);
  }

  &.tool-message {
    gap: var(--space-1);
    padding-block: 0;
  }
}

.transcript-byline {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
  align-items: baseline;
  color: var(--color-text-muted);
  font: var(--font-note);

  & .transcript-time {
    margin-inline-start: auto;
  }

  & .transcript-speaker {
    color: var(--color-text);
  }
}

.transcript-text {
  line-height: var(--line-height-normal);
}

.transcript-output {
  max-width: 100%;
  padding: var(--space-3);
  margin: 0;
  font: var(--font-note);
  font-family: var(--font-family-mono);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  background: var(--color-surface-recess);
  border-radius: var(--radius-control);
}
</style>
