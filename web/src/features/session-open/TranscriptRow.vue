<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import TranscriptByline from '@/features/session-open/TranscriptByline.vue'
import TranscriptDetail from '@/features/session-open/TranscriptDetail.vue'
import { transcriptMessage } from '@/features/session-open/transcriptMessage.ts'

import type { TranscriptEntry, TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import CollapsibleText from '@/shared/ui/CollapsibleText.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  entry: TranscriptEntry
  target: TranscriptTarget
  callNumber?: number
  outcome?: TranscriptEntry['status'] | 'received' | 'unknown'
  repeatTime?: boolean
  result?: TranscriptEntry
  sameDay?: boolean
  toolName?: string
}>()
const emit = defineEmits<{ child: [target: TranscriptTarget, trigger: HTMLElement]; inspect: [] }>()
const { t, d } = useI18n()
const opened = ref(false)
const userMessage = computed(() => props.entry.kind === 'user')
const files = computed(() =>
  userMessage.value && props.entry.text ? transcriptMessage(props.entry.text) : undefined,
)
const body = computed(() => files.value?.request ?? props.entry.text)
const original = ref(false)
const toolMessage = computed(() => props.entry.kind === 'tool' || props.entry.kind === 'result')
const speaker = computed(() => {
  if (userMessage.value && !props.entry.name) return ''
  if (props.entry.kind === 'result') {
    const tool = props.toolName ?? props.entry.name
    return tool ? `${t('transcript.result')} · ${tool}` : t('transcript.result')
  }
  const name = props.entry.name || t(`transcript.${props.entry.kind}`)
  return props.toolName && props.toolName !== name ? `${name} · ${props.toolName}` : name
})

const parts = computed(() =>
  [props.entry, props.result].flatMap((part) =>
    part?.detail_token
      ? [
          {
            token: part.detail_token,
            input: part.kind === 'tool',
            command: part.kind === 'tool' ? part.name : undefined,
            label: t(part.kind === 'tool' ? 'transcript.input' : 'transcript.output'),
            clipped: part.truncated,
          },
        ]
      : [],
  ),
)
// A later result or a prepended input was not part of the reader's original request.
const visibleTokens = ref<string[]>([])
const revealed = (token: string) => visibleTokens.value.includes(token)
function reveal(token: string) {
  visibleTokens.value.push(token)
}
watch(opened, (show) => {
  if (show) emit('inspect')
  visibleTokens.value = show ? parts.value.map((part) => part.token) : []
})
const detailLabel = computed(() =>
  parts.value.length > 1 ? t('transcript.both') : parts.value[0]?.label,
)
const pair = computed(() => props.entry.pair_id)
const timedCall = computed(
  () => props.entry.kind === 'tool' && props.entry.name === 'exec' && !props.entry.text?.trim(),
)
function formatTime(short: boolean) {
  const value = new Date(props.entry.at ?? '')
  if (Number.isNaN(value.valueOf())) return ''
  const key = short ? 'clock' : 'activity'
  return timedCall.value ? d(value, { key, second: '2-digit' }) : d(value, key)
}
const timestamp = computed(() => formatTime(false))
const hasDetails = computed(
  () => detailLabel.value || (toolMessage.value && (pair.value || timestamp.value)),
)
const fallback = computed<'unknown' | 'received' | undefined>(() => {
  if (props.entry.kind === 'result' || props.result) return 'received'
  return props.entry.kind === 'tool' ? 'unknown' : undefined
})
const byline = computed(() => ({
  callNumber: props.callNumber,
  speaker: speaker.value,
  at: props.entry.at,
  timestamp: props.repeatTime && !timedCall.value ? '' : formatTime(Boolean(props.sameDay)),
  description: props.entry.kind === 'tool' ? props.entry.text?.trim() : undefined,
  result: props.entry.status ?? props.result?.status ?? props.outcome ?? fallback.value,
}))
const inlineHeading = computed(() => hasDetails.value && !props.entry.child)
const childLabel = computed(() => {
  const { child, name } = props.entry
  return [t('transcript.child'), name, child?.agent_id ?? child?.session_id]
    .filter(Boolean)
    .join(' · ')
})
function openChild(event: MouseEvent) {
  if (props.entry.child && event.currentTarget instanceof HTMLElement) {
    emit('inspect')
    emit('child', props.entry.child, event.currentTarget)
  }
}
</script>
<template>
  <li
    tabindex="-1"
    class="transcript-row"
    :data-transcript-entry="entry.id"
    :data-transcript-result="result?.id"
    :class="{
      'user-message': userMessage,
      'tool-message': toolMessage,
    }"
    @focusin="emit('inspect')"
  >
    <TranscriptByline
      v-if="!inlineHeading && (speaker || byline.timestamp || entry.child)"
      v-bind="byline"
      class="transcript-head"
    >
      <VButton
        v-if="entry.child"
        v-tooltip.name="childLabel"
        variant="ghost"
        size="inline"
        :aria-label="childLabel"
        icon
        @click="openChild"
      >
        <VIcon
          name="message-square"
          :size="16"
        />
      </VButton>
    </TranscriptByline>
    <CollapsibleText
      v-if="
        body && (entry.kind === 'user' || entry.kind === 'assistant' || entry.kind === 'subagent')
      "
      class="transcript-text"
      :text="body"
      :lines="16"
      keep-table-words
    />
    <VDisclosure
      v-if="files"
      v-model:open="original"
      class="transcript-disclosure"
      trailing
    >
      <template #summary>
        <span>{{ files.names }}</span>
        <span class="transcript-original">{{ t('transcript.original') }}</span>
      </template>
      <pre
        v-if="original"
        class="transcript-source"
        >{{ entry.text }}</pre>
    </VDisclosure>
    <small v-if="!opened && (entry.truncated || result?.truncated)">{{
      t('transcript.clipped')
    }}</small>
    <VDisclosure
      v-if="hasDetails"
      v-model:open="opened"
      class="transcript-disclosure"
      trailing
    >
      <template #summary>
        <TranscriptByline
          v-if="inlineHeading"
          v-bind="byline"
        />
        <span
          v-if="!inlineHeading"
          class="visually-hidden"
          >{{ speaker }} #{{ callNumber }}</span
        >
        <span class="visually-hidden">{{ detailLabel || t('transcript.callDetails') }}</span>
      </template>
      <template v-if="opened">
        <p
          v-if="toolMessage && (pair || timestamp)"
          class="transcript-call-meta"
        >
          <time
            v-if="timestamp"
            :datetime="entry.at"
            >{{ timestamp }}</time
          >
          <span v-if="pair"
            >{{ t('transcript.callId') }} <code>{{ pair }}</code></span
          >
        </p>
        <div
          v-for="part in parts"
          :key="part.token"
          class="transcript-part"
        >
          <template v-if="revealed(part.token)">
            <TranscriptDetail
              :token="part.token"
              :label="part.label"
              :input="part.input"
              :command="part.command"
              :clipped="part.clipped"
              :target="target"
            />
          </template>
          <VButton
            v-else
            variant="text"
            size="inline"
            @click="reveal(part.token)"
            >{{ part.label }}</VButton
          >
        </div>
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
    justify-self: end;
    max-width: min(100%, 74ch);
    padding: var(--space-3);
    background: var(--color-surface-sheet);
    border-radius: var(--radius-card);
  }

  &.tool-message {
    gap: var(--space-1);
    padding-block: 0;

    /* A head outside the disclosure starts where its toggle's words start. */
    & .transcript-head {
      padding-inline: var(--space-fill-inset);
    }
  }
}

.transcript-text {
  line-height: var(--line-height-reading);
}

.transcript-disclosure {
  --font-disclosure: var(--font-control);
}

.transcript-original {
  margin-inline-start: auto;
  color: var(--color-text-muted);
}

.transcript-call-meta,
.transcript-part {
  padding-inline-start: var(--space-2);
  border-inline-start: 1px solid var(--color-rule-strong);
}

.transcript-source {
  min-width: 0;
  margin: 0;
  font: var(--font-note);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.transcript-call-meta {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  margin: 0 0 var(--space-1);
  color: var(--color-text-muted);
  font: var(--font-note);
}

.transcript-part {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-1);
  font: var(--font-note);
}
</style>
