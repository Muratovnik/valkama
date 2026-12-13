<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import TranscriptByline from '@/features/session-open/TranscriptByline.vue'

import { transcriptDetail } from '@/shared/api/sessionTranscriptApi.ts'
import type { TranscriptEntry, TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import RichText from '@/shared/ui/RichText.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  entry: TranscriptEntry
  target: TranscriptTarget
  partner?: TranscriptEntry | null
  previous?: TranscriptEntry
}>()
const emit = defineEmits<{ child: [target: TranscriptTarget, trigger: HTMLElement] }>()
const { t, d } = useI18n()
const opened = ref(false)
const detail = shallowRef<Awaited<ReturnType<typeof transcriptDetail>> | null>(null)
const failed = ref(false)
const retry = ref(0)
const userMessage = computed(() => props.entry.kind === 'user')
const toolMessage = computed(() => props.entry.kind === 'tool' || props.entry.kind === 'result')
const toolName = computed(() => (props.entry.kind === 'result' ? props.partner?.name : undefined))
const adjacentTool = computed(() =>
  props.partner === props.previous && (!props.entry.name || props.entry.name === toolName.value)
    ? toolName.value
    : undefined,
)
const speaker = computed(() => {
  if (adjacentTool.value) return t('transcript.result')
  const name = props.entry.name || t(`transcript.${props.entry.kind}`)
  return toolName.value && toolName.value !== name ? `${name} · ${toolName.value}` : name
})
const result = computed<'ok' | 'error' | 'received' | 'unknown' | undefined>(() => {
  if (props.entry.kind === 'tool')
    return props.partner ? (props.partner.status ?? 'received') : 'unknown'
  if (props.entry.kind === 'result') return props.entry.status ?? 'received'
  return props.entry.status
})
const detailLabel = computed(() =>
  props.entry.kind === 'tool' ? t('transcript.input') : t('transcript.output'),
)
const timestamp = computed(() => {
  const value = new Date(props.entry.at ?? '')
  return Number.isNaN(value.valueOf()) ? '' : d(value, 'activity')
})
const byline = computed(() => ({
  at: props.entry.at,
  pair: props.entry.pair_id?.slice(0, 8),
  result: result.value,
  speaker: speaker.value,
  timestamp: timestamp.value,
}))
watch([opened, retry, () => props.entry.detail_token], async ([show, , token], _, cleanup) => {
  detail.value = null
  failed.value = false
  if (!show || !token) return
  const controller = new AbortController()
  cleanup(() => controller.abort())
  try {
    const response = await transcriptDetail(props.target, token, controller.signal)
    if (!controller.signal.aborted) detail.value = response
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
    :aria-description="adjacentTool"
    :class="{
      'user-message': userMessage,
      'tool-message': toolMessage,
    }"
  >
    <TranscriptByline
      v-if="!entry.detail_token"
      v-bind="byline"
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
    </TranscriptByline>
    <RichText
      v-if="
        entry.text &&
        (entry.kind === 'user' || entry.kind === 'assistant' || entry.kind === 'subagent')
      "
      class="transcript-text"
      :source="entry.text"
    />
    <VDisclosure
      v-if="entry.detail_token"
      v-model:open="opened"
      trailing
    >
      <template #summary>
        <span class="visually-hidden">{{ detailLabel }}</span>
        <TranscriptByline v-bind="byline" />
      </template>
      <template v-if="opened">
        <pre
          v-if="detail"
          class="transcript-output"
          role="region"
          tabindex="0"
          :aria-label="detailLabel"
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
    <small v-if="entry.truncated && !detail?.truncated">{{ t('transcript.clipped') }}</small>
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

.transcript-text {
  line-height: var(--line-height-normal);
}

.transcript-output {
  max-width: 100%;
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
