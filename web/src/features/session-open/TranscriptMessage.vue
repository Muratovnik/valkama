<script setup lang="ts">
/**
 * What somebody said: the person, the agent, or a subagent by its name.
 *
 * The person's words stand in a bubble at the line's end and the agent's run down the column, so
 * which is which needs no caption; a screen reader is told. The bubble holds its time, after the
 * last word where the line has room for it. What an agent said has no frame to hold one, and a
 * line of its own under some messages alone broke the step between them, so its time comes up with
 * the pointer in the room already between two entries.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { transcriptMessage } from '@/features/session-open/transcriptMessage.ts'
import type { ConversationRow } from '@/features/session-open/transcriptRows.ts'

import { transcriptDetail } from '@/shared/api/sessionTranscriptApi.ts'
import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'
import CollapsibleText from '@/shared/ui/CollapsibleText.vue'
import RichText from '@/shared/ui/RichText.vue'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  row: ConversationRow
  target: TranscriptTarget
  /** A find came to words in it, so it stands open to its end. */
  opened?: boolean
}>()
const emit = defineEmits<{ child: [target: TranscriptTarget, trigger: HTMLElement]; inspect: [] }>()
const { t, d } = useI18n()
const moment = useMoment()
const entry = computed(() => props.row.entry)
const userMessage = computed(() => entry.value.kind === 'user')
const expanded = ref(false)
const messageState = ref<'idle' | 'reading' | 'failed' | 'complete' | 'partial'>('idle')
const rest = ref('')
watch([() => entry.value.continuation, () => props.target], () => {
  expanded.value = false
  rest.value = ''
  messageState.value = 'idle'
})
watch(expanded, async (show, _, cleanup) => {
  let token = entry.value.continuation
  if (!show || !token || rest.value) return
  emit('inspect')
  const controller = new AbortController()
  cleanup(() => controller.abort())
  messageState.value = 'reading'
  let text = ''
  try {
    while (token) {
      const part = await transcriptDetail(props.target, token, controller.signal)
      if (controller.signal.aborted) return
      text += part.text
      token = part.continuation
      if (!token) {
        rest.value = text
        messageState.value = part.truncated ? 'partial' : 'complete'
      }
    }
  } catch {
    if (!controller.signal.aborted) messageState.value = 'failed'
  }
})
watch(
  () => props.opened,
  (asked) => {
    if (asked && entry.value.continuation) expanded.value = true
  },
  { immediate: true },
)
const showingRest = computed(() => expanded.value && Boolean(rest.value))
const reading = computed(() => messageState.value === 'reading')
const messageLabel = computed(() =>
  t(showingRest.value ? 'transcript.hideMessage' : 'transcript.showMessage'),
)
/** The opening the page carries, up to its last whole paragraph: a cut inside one shows marks. */
const opening = computed(() => {
  const text = entry.value.text ?? ''
  const end = entry.value.continuation ? text.lastIndexOf('\n\n') : -1
  return end > text.length / 3 ? text.slice(0, end) : text
})
const message = computed(() =>
  showingRest.value ? (entry.value.text ?? '') + rest.value : opening.value,
)
const files = computed(() =>
  userMessage.value && message.value ? transcriptMessage(message.value) : undefined,
)
const body = computed(() => files.value?.request ?? message.value)
const original = ref(false)
/** What the reader came for stands open: the answer that ended a turn, and a text read to its end. */
const whole = computed(() => entry.value.final || showingRest.value || props.opened)

/** A name is a sender's own; the two who always speak here are told apart by their place. */
const speaker = computed(() => entry.value.name || t(`transcript.${entry.value.kind}`))
const agent = computed(() => entry.value.kind === 'subagent')
const time = computed(() => {
  const at = new Date(entry.value.at ?? '')
  if (Number.isNaN(at.valueOf())) return ''
  const today = at.toDateString() === new Date().toDateString()
  return today || props.row.sameDay ? d(at, 'clock') : moment(at)
})
const childLabel = computed(() => `${t('transcript.child')} · ${speaker.value}`)
function openChild(event: MouseEvent) {
  if (!entry.value.child || !(event.currentTarget instanceof HTMLElement)) return
  emit('inspect')
  emit('child', entry.value.child, event.currentTarget)
}
</script>

<template>
  <li
    class="transcript-message reveal-row"
    tabindex="-1"
    :class="{ 'user-message': userMessage }"
    :data-transcript-entry="entry.id"
    @focusin="emit('inspect')"
  >
    <div
      v-if="agent"
      class="message-agent"
    >
      <VButton
        v-if="entry.child"
        variant="text"
        size="inline"
        :aria-label="childLabel"
        flush
        @click="openChild"
      >
        <VIcon
          name="agent"
          :size="16"
        />
        {{ speaker }}
      </VButton>
      <strong
        v-else
        class="message-speaker"
        >{{ speaker }}</strong
      >
      <time
        v-if="time"
        class="message-time reveal"
        :datetime="entry.at"
        >{{ time }}</time
      >
    </div>
    <strong
      v-else
      class="message-speaker"
      :class="{ 'visually-hidden': !entry.name }"
      >{{ speaker }}</strong
    >
    <div
      v-if="body || files || entry.truncated"
      class="message-body"
    >
      <RichText
        v-if="whole && body"
        class="message-text"
        :source="body"
      />
      <CollapsibleText
        v-else-if="body"
        class="message-text"
        :text="body"
        :lines="16"
      />
      <VDisclosure
        v-if="files"
        v-model:open="original"
        trailing
      >
        <template #summary>
          <span>{{ files.names }}</span>
          <span class="message-original">{{ t('transcript.original') }}</span>
        </template>
        <pre
          v-if="original"
          class="message-source"
          >{{ message }}</pre>
      </VDisclosure>
      <template v-if="entry.truncated">
        <small
          v-if="messageState === 'failed'"
          role="status"
          >{{ t('transcript.messageUnavailable') }}</small
        >
        <VButton
          v-else-if="entry.continuation"
          class="message-more"
          size="inline"
          variant="text"
          :aria-expanded="showingRest"
          :aria-busy="reading"
          flush
          @click="!reading && (expanded = !expanded)"
          >{{ messageLabel }}</VButton
        >
        <small v-if="!entry.continuation || (showingRest && messageState === 'partial')">{{
          t('transcript.messageLimit')
        }}</small>
      </template>
      <time
        v-if="time && userMessage"
        class="message-time"
        :datetime="entry.at"
        >{{ time }}</time
      >
    </div>
    <time
      v-if="time && !agent && !userMessage"
      class="message-time message-time-over reveal"
      :datetime="entry.at"
      >{{ time }}</time
    >
  </li>
</template>

<style scoped>
.transcript-message {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-1);
  justify-items: start;
  min-width: 0;
  overflow-wrap: anywhere;
}

.message-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-2);
  justify-self: stretch;
  min-width: 0;
}

.user-message {
  justify-items: end;
  justify-self: end;
  max-width: 80%;

  /* The time follows the last word on its line, or stands at the end of one more line. */
  & .message-body {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-1) var(--space-3);
    justify-content: end;
    justify-self: end;
    align-items: end;
    padding: var(--space-3);
    background: var(--color-surface-sheet);
    border-radius: var(--radius-card);

    & > :not(.message-text, .message-time) {
      flex: 1 1 100%;
      justify-content: start;
    }
  }
}

.message-text {
  --rich-table-reach: var(--transcript-table-reach);

  flex: 1 1 auto;
  min-width: 0;
  font: var(--font-reading);

  /* What the person said stands on a sheet of its own, which a table does not leave. */
  .user-message & {
    --rich-table-reach: 0px;
  }
}

.message-more {
  justify-self: start;
}

.message-speaker {
  font: var(--font-label);
}

/* An agent's name is a line of the log, and the next such line stands right under it, so its time
   stands beside it. */
.message-agent {
  display: flex;
  gap: var(--space-2);
  align-items: baseline;
  max-width: 100%;
}

.message-original {
  margin-inline-start: auto;
  color: var(--color-text-muted);
}

.message-source {
  min-width: 0;
  margin: 0;
  font: var(--font-detail);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.message-time {
  flex: none;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

/* In the room between two entries, which is a line of this type and a step tall. */
.message-time-over {
  position: absolute;
  inset-block-start: 100%;
  inset-inline-start: 0;
}
</style>

<style scoped src="@/shared/ui/reveal.css"></style>
