<script setup lang="ts">
/**
 * One call of a tool: a line of the log that opens to the command and its output in one frame.
 *
 * The line says what was done in the agent's own words, else how the command begins, else by the
 * tool's name, then what is out of the ordinary, that it failed, waits or has no result, and when it was
 * made (`CallWords`). The frame's head names the tool and says how long it took. Opening it asks
 * the server for its input and its output, and for a result that comes later.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import CallWords from '@/features/session-open/CallWords.vue'
import { toolKind, toolName } from '@/features/session-open/toolWords.ts'
import TranscriptDetail from '@/features/session-open/TranscriptDetail.vue'
import type { ConversationRow } from '@/features/session-open/transcriptRows.ts'
import { callOutcome } from '@/features/session-open/transcriptRun.ts'

import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { MINUTE, spanWords, spanWordsOf } from '@/shared/lib/timeSpan.ts'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = defineProps<{ row: ConversationRow; target: TranscriptTarget }>()
const emit = defineEmits<{ inspect: [] }>()
const { t, d } = useI18n()
const SECOND = 1000
const opened = ref(false)
watch(opened, (show) => {
  if (show) emit('inspect')
})

const entry = computed(() => props.row.entry)
const parts = computed(() =>
  [entry.value, props.row.result].flatMap((part) => {
    if (!part?.detail_token) return []
    const input = part.kind === 'tool'
    return [
      {
        token: part.detail_token,
        input,
        command: input ? part.name : undefined,
        label: t(input ? 'transcript.input' : 'transcript.output'),
        clipped: part.truncated,
      },
    ]
  }),
)
const time = computed(() => {
  const at = new Date(entry.value.at ?? '')
  return Number.isNaN(at.valueOf()) ? '' : d(at, { key: 'clock', second: '2-digit' })
})
/** A question asked of the reader is named as one, not by the client's name for the tool. */
const name = computed(() =>
  toolKind(entry.value.name) === 'ask'
    ? t('transcript.ask')
    : toolName(entry.value.name) || t(`transcript.${entry.value.kind}`),
)
const said = computed(() => (entry.value.kind === 'tool' ? entry.value.text?.trim() : ''))
/** From the call to its result, where both are known: a second is the least that is said. */
const took = computed(() => {
  const span = Date.parse(props.row.result?.at ?? '') - Date.parse(entry.value.at ?? '')
  if (Number.isNaN(span) || span < SECOND) return ''
  if (span >= MINUTE) return spanWords(span, spanWordsOf(t))
  return t('time.seconds', { count: Math.floor(span / SECOND) })
})
/** The line has said the name of a tool with no words of its own, so its frame says what it is. */
const frameName = computed(() => {
  if (said.value || entry.value.command) return name.value
  return t(parts.value[0]?.input ? 'transcript.command' : 'transcript.output')
})
const outcome = computed(() => callOutcome(props.row))
/** A call the journal keeps nothing more about is a line: a chevron would open an empty frame. */
const opens = computed(() => opened.value || props.row.waiting || parts.value.length > 0)
</script>

<template>
  <li
    class="transcript-call"
    tabindex="-1"
    :data-transcript-entry="entry.id"
    :data-transcript-result="row.result?.id"
    @focusin="emit('inspect')"
  >
    <VDisclosure
      v-if="opens"
      v-model:open="opened"
      class="call"
      trailing
    >
      <template #summary>
        <CallWords
          :said="said"
          :command="entry.command"
          :name="name"
          :tool="entry.name"
          :at="entry.at"
          :time="time"
          :outcome="outcome"
          :opened="opened"
        />
      </template>
      <div
        v-if="opened"
        class="call-frame"
      >
        <p class="call-head">
          <span>{{ frameName }}</span>
          <span v-if="took">{{ t('transcript.took', { time: took }) }}</span>
        </p>
        <TranscriptDetail
          v-for="part in parts"
          :key="part.token"
          class="call-part"
          :token="part.token"
          :label="part.label"
          :input="part.input"
          :command="part.command"
          :clipped="part.clipped"
          :target="target"
        />
        <p
          v-if="!parts.length"
          class="call-empty"
        >
          {{ t('transcript.noDetails') }}
        </p>
      </div>
    </VDisclosure>
    <div
      v-else
      class="call-line"
    >
      <CallWords
        :said="said"
        :command="entry.command"
        :name="name"
        :tool="entry.name"
        :at="entry.at"
        :time="time"
        :outcome="outcome"
      />
    </div>
  </li>
</template>

<style scoped>
.transcript-call {
  --size-call-chevron: 16px;

  min-width: 0;
  overflow-wrap: anywhere;
}

/* The fill under the pointer reaches past the line by its inset at either end, so the glyph and
   the chevron stand on the edges of the text round them. */
.call {
  --font-disclosure: var(--font-detail);
  --space-disclosure-gap: var(--space-1);

  grid-template-columns: minmax(0, 1fr);
  margin-inline: calc(-1 * var(--space-fill-inset));
}

/* As the line of a call that opens stands, less its chevron, whose room it keeps: the times of
   both are one column. */
.call-line {
  display: flex;
  align-items: center;
  min-block-size: var(--size-control-inline);
  padding-inline-end: calc(var(--size-call-chevron) + var(--space-1));
  color: var(--color-text-muted);
  font: var(--font-detail);
}

/* The command and what it printed are one thing, so they stand in one frame with a line
   between them, and the line of the next call stands clear of it. */
.call-frame {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  margin-block-end: var(--space-3);
  margin-inline: var(--space-fill-inset);
  background: var(--color-well);
  border-radius: var(--radius-card);
}

.call-head {
  display: flex;
  gap: var(--space-3);
  justify-content: space-between;
  padding: var(--space-2) var(--space-3) 0;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.call-part + .call-part {
  border-block-start: 1px solid var(--color-rule);
}

.call-empty {
  padding: var(--space-2) var(--space-3) var(--space-3);
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
