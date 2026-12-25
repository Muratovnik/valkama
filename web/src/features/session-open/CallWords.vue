<script setup lang="ts">
/**
 * A call's line in its columns: the kind of tool by its glyph, what was done, and at the end how
 * it ended where that is out of the ordinary and when it was made. The glyph says a client's own
 * tool, so its name is written only for a tool of a server, which has none of its own; a screen
 * reader is told either.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { toolKind } from '@/features/session-open/toolWords.ts'
import type { ToolKind } from '@/features/session-open/toolWords.ts'
import type { callOutcome } from '@/features/session-open/transcriptRun.ts'

import { plainText } from '@/shared/lib/richText.ts'
import SemanticState from '@/shared/ui/SemanticState.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  name: string
  outcome: ReturnType<typeof callOutcome>
  time: string
  at?: string
  /** How a command begins that the agent gave no words of its own. */
  command?: string
  /** The call is open, and its frame names the tool. */
  opened?: boolean
  said?: string
  tool?: string
}>()
const { t } = useI18n()
const GLYPHS: Record<ToolKind, string> = {
  agent: 'agent',
  ask: 'session-asks',
  command: 'terminal',
  edit: 'edit',
  other: 'tool',
  read: 'document',
  search: 'search',
  web: 'web',
}
const OUTCOMES = {
  error: 'transcript.error',
  waiting: 'transcript.waiting',
  asks: 'transcript.asks',
  unknown: 'transcript.noResult',
} as const
const kind = computed(() => toolKind(props.tool))
/** The glyph has told a client's own tool, and the frame of an open call names any. */
const told = computed(() => props.opened || kind.value !== 'other')
/** A path, a pattern or an address is no text with marks, and reads as it was given. */
const AS_GIVEN = new Set<ToolKind>(['edit', 'read', 'search', 'web'])
const words = computed(() => {
  const { command, name, said } = props
  if (!said) return command || name
  return AS_GIVEN.has(kind.value) ? said : plainText(said)
})
const outcomeHint = computed(() =>
  props.outcome === 'unknown' ? t('transcript.noResultHint') : undefined,
)
</script>

<template>
  <span class="call-columns">
    <VIcon
      class="call-kind"
      :name="GLYPHS[kind]"
      :size="16"
    />
    <span
      class="call-words"
      :class="{ 'call-command one-line': !said && command }"
      data-transcript-call
      >{{ words }}</span
    >
    <span class="call-end">
      <SemanticState
        v-if="outcome"
        v-tooltip.detail="outcomeHint"
        dimension="transcript-result"
        variant="inline"
        :state="outcome"
        :label="t(OUTCOMES[outcome])"
        quiet
      />
      <span
        v-if="said || command"
        class="call-tool"
        :class="{ 'visually-hidden': told }"
        >{{ name }}</span
      >
      <time
        v-if="time"
        class="call-time"
        :datetime="at"
        >{{ time }}</time
      >
    </span>
  </span>
</template>

<style scoped>
.call-columns {
  display: grid;
  flex: 1;
  grid-template-columns: auto minmax(0, 1fr) auto;
  gap: var(--space-2);
  min-width: 0;
  text-align: start;
  overflow-wrap: anywhere;
}

.call-words {
  align-self: baseline;
}

/* One line of a command: the open call holds the whole of it. */
.call-command {
  font: var(--font-code);
}

/* The glyph belongs to the first line of the words, whose middle it stands at. */
.call-kind {
  margin-block-start: calc((1lh - 16px) / 2);
  color: var(--color-text-muted);
}

.call-end {
  display: flex;
  gap: var(--space-3);
  align-items: baseline;
  align-self: baseline;
  color: var(--color-text-muted);
  white-space: nowrap;
}

.call-time {
  font-variant-numeric: tabular-nums;
}

/* In a narrow conversation the line is the words' own, and the open call names the tool. */
@container (width <= 624px) {
  .call-tool {
    display: none;
  }
}
</style>
