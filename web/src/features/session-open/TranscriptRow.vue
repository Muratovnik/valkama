<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import TranscriptDetail from '@/features/session-open/TranscriptDetail.vue'

import type { TranscriptEntry, TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import CollapsibleText from '@/shared/ui/CollapsibleText.vue'
import SemanticState from '@/shared/ui/SemanticState.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  entry: TranscriptEntry
  target: TranscriptTarget
  missing?: boolean
  repeatTime?: boolean
  result?: TranscriptEntry
  toolName?: string
}>()
const emit = defineEmits<{ child: [target: TranscriptTarget, trigger: HTMLElement] }>()
const { t, d } = useI18n()
const opened = ref(false)
const userMessage = computed(() => props.entry.kind === 'user')
const toolMessage = computed(() => props.entry.kind === 'tool' || props.entry.kind === 'result')
const speaker = computed(() => {
  const name = props.entry.name || t(`transcript.${props.entry.kind}`)
  return props.toolName && props.toolName !== name ? `${name} · ${props.toolName}` : name
})

const outcome = computed(() => props.result?.status ?? props.entry.status)
const resultState = computed(() => (outcome.value === 'error' ? 'failed' : 'normal'))
const parts = computed(() =>
  [props.entry, props.result].flatMap((part) =>
    part?.detail_token
      ? [
          {
            token: part.detail_token,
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
  visibleTokens.value = show ? parts.value.map((part) => part.token) : []
})
const detailLabel = computed(() =>
  parts.value.length > 1 ? t('transcript.both') : parts.value[0]?.label,
)
const pair = computed(() => props.entry.pair_id)
const timestamp = computed(() => {
  const value = new Date(props.entry.at ?? '')
  return Number.isNaN(value.valueOf()) ? '' : d(value, 'activity')
})
const hasDetails = computed(
  () => detailLabel.value || (toolMessage.value && (pair.value || timestamp.value)),
)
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
      <CollapsibleText
        v-if="toolMessage && speaker.length > 36"
        class="transcript-speaker"
        :reset-key="speaker"
        :lines="1"
        ><strong>{{ speaker }}</strong></CollapsibleText
      >
      <strong
        v-else
        class="transcript-speaker"
        >{{ speaker }}</strong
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
      <SemanticState
        v-if="outcome"
        dimension="session-feed-result"
        :state="resultState"
        :label="t(`transcript.${outcome}`)"
      />
      <span v-else-if="result">{{ t('transcript.returned') }}</span>
      <span v-else-if="missing">{{ t('transcript.noResult') }}</span>
      <time
        v-if="timestamp && !repeatTime"
        class="transcript-time"
        :datetime="entry.at"
        >{{ timestamp }}</time
      >
    </div>
    <CollapsibleText
      v-if="
        entry.text &&
        (entry.kind === 'user' || entry.kind === 'assistant' || entry.kind === 'subagent')
      "
      class="transcript-text"
      :text="entry.text"
      :lines="16"
      keep-table-words
    />
    <small v-if="!opened && (entry.truncated || result?.truncated)">{{
      t('transcript.clipped')
    }}</small>
    <VDisclosure
      v-if="hasDetails"
      v-model:open="opened"
      class="transcript-disclosure"
    >
      <template #summary>{{ detailLabel || t('transcript.callDetails') }}</template>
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
            <strong v-if="parts.length > 1">{{ part.label }}</strong>
            <TranscriptDetail
              :token="part.token"
              :label="part.label"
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
    padding: var(--space-3);
    background: var(--color-surface-sheet);
    border-radius: var(--radius-card);
  }

  &.tool-message {
    gap: var(--space-1);
    padding: var(--space-2) var(--space-3);
    background: var(--color-surface-sheet);
    border-radius: var(--radius-control);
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
    min-width: 0;
    color: var(--color-text);
  }
}

.transcript-text {
  line-height: var(--line-height-normal);
}

.transcript-disclosure {
  --font-disclosure: var(--font-control);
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
