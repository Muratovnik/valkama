<script setup lang="ts">
/**
 * One conversation: a session's own or one of its agents'. Each data-transcript-entry identifies
 * a row in this page only. A data-transcript-group marks a foldable run. Its entries remain
 * searchable when folded.
 *
 * The reader moves by the rail at the side, to any of the person's messages, and by the menu of
 * the host's head, to a loaded answer or failed tool and back to the row at the reading edge.
 * Neither opens details, changes the order or loses the page of another conversation. A word said
 * anywhere in it is found by the conversation's own find (`useTranscriptFind`), whose bar stands
 * over the feed's end corner.
 */
import { computed, nextTick, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import ReplyRail from '@/features/session-open/ReplyRail.vue'
import SessionActivity from '@/features/session-open/SessionActivity.vue'
import {
  branchKey,
  longSilent,
  transcriptBranches,
} from '@/features/session-open/transcriptBranches.ts'
import TranscriptCall from '@/features/session-open/TranscriptCall.vue'
import TranscriptMessage from '@/features/session-open/TranscriptMessage.vue'
import { transcriptBlocks, transcriptRows } from '@/features/session-open/transcriptRows.ts'
import type { ConversationRow } from '@/features/session-open/transcriptRows.ts'
import TranscriptRun from '@/features/session-open/TranscriptRun.vue'
import { useReplies } from '@/features/session-open/useReplies.ts'
import type { ReplyMark } from '@/features/session-open/useReplies.ts'
import { useTranscriptFind } from '@/features/session-open/useTranscriptFind.ts'
import { useTranscriptHistory } from '@/features/session-open/useTranscriptHistory.ts'
import { useTranscriptJumps } from '@/features/session-open/useTranscriptJumps.ts'

import type { TranscriptEntry, TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import { useTranscriptOpening } from '@/shared/lib/sessionReading.ts'
import FindBar from '@/shared/ui/FindBar.vue'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import WaitBlock from '@/shared/ui/wait/WaitBlock.vue'

const props = defineProps<{ active: boolean; target: TranscriptTarget }>()
const emit = defineEmits<{
  child: [target: TranscriptTarget, trigger: HTMLElement]
}>()
const { t } = useI18n()
const root = useTemplateRef<HTMLElement>('root')
const feed = useTemplateRef<HTMLElement>('feed')
const list = useTemplateRef<HTMLOListElement>('list')
const {
  entries,
  live,
  current,
  tool,
  children,
  state,
  verifiedOnly,
  prepending,
  filling,
  paused,
  openAt,
  hasEarlier,
  fromEnd,
  away,
  unread,
  skipped,
  hasNewer,
  busy,
  failed,
  read,
  jump,
  rememberReading,
  scrolled,
} = useTranscriptHistory(props.target, () => props.active, feed, list)

const wait = useLoadingPresence(
  () => prepending.value || filling.value || state.value === 'loading',
)
/** The log is shown once it fills its room: read page by page, it filled it before the reader. */
const reading = computed(() => state.value === 'loading' || filling.value)
/** The button gives its place to the sign of the read, so the keys go on in the conversation. */
function readEarlier() {
  feed.value?.focus({ preventScroll: true })
  void read('earlier')
}
const waitSeen = computed(() => wait.shown.value)
/** What stands instead of the entries, once they have been read. */
const standIn = computed(() => {
  if (reading.value) return ''
  if (state.value !== 'ready') return state.value
  if (verifiedOnly.value) return 'verifiedOnly'
  return entries.value.length ? '' : 'empty'
})
const reader = useTranscriptOpening()
const activeSession = computed(
  () => props.active && live.value && state.value === 'ready' && !failed.value,
)
const agent = computed(() => Boolean(props.target.agent_id || props.target.via))
const doing = computed(() =>
  activeSession.value && !agent.value ? reader.doing(props.target.session_id) : null,
)
/** An agent has no record of a turn: that it works is known by its journal being written. */
const agentAtWork = computed(
  () =>
    activeSession.value && agent.value && !hasNewer.value && !longSilent(entries.value.at(-1)?.at),
)
/** What is being done now, said here once its own line of the log is out of sight. */
const currentDescription = computed(() => {
  if (!away.value) return undefined
  const call = tool.value
  const session = doing.value
  return session?.state === 'working' && call && call.at >= Date.parse(session.since ?? '')
    ? call.description
    : undefined
})
const canJump = computed(() => state.value === 'ready' && (away.value || unread.value > 0))
const jumpLabel = computed(() => {
  const latest = t('transcript.latest')
  return unread.value ? `${latest} · ${t('transcript.new', { count: unread.value })}` : latest
})
function showLatest() {
  jump()
  moveFocus(feed.value, { preventScroll: true })
}

// Each mounted page keeps its own reading position while a child conversation is on top.
const marks = useReplies(props.target, () => props.active && state.value === 'ready', entries, {
  feed,
  list,
})
const { menu: jumps, visit } = useTranscriptJumps(feed, entries, t, {
  reading: rememberReading,
  toLastSaid: () => {
    const last = marks.value.at(-1)
    return last && (() => void visitReply(last))
  },
})
async function visitReply({ id, from }: ReplyMark) {
  if (!entries.value.some((entry) => entry.id === id)) await openAt(from)
  await nextTick()
  visit(id)
}

const bar = useTemplateRef<InstanceType<typeof FindBar>>('bar')
const find = useTranscriptFind({
  bar: () => bar.value,
  entries,
  openAt,
  target: props.target,
  tellPlace: scrolled,
  view: { feed, list, root },
})
const { at, close, input, notice, open: finding, opened, searching, step, total, type } = find
const isOpened = ({ entry }: ConversationRow) => opened.value.has(entry.id)

const branches = computed(() => transcriptBranches(children.value, entries.value, live.value))
function labelFor(child: TranscriptTarget) {
  return branches.value.get(branchKey(child))?.label
}
function named(entry: TranscriptEntry) {
  if (entry.kind !== 'subagent' || !entry.child) return entry
  const name = labelFor(entry.child)
  return name && name !== entry.name ? { ...entry, name } : entry
}
const rows = computed<ReturnType<typeof transcriptRows>>((previous) =>
  transcriptRows(
    entries.value.map((entry) => named(entry)),
    current.value,
    previous,
  ),
)

// Group only when the journal changes. A row the reader is inspecting
// must not move inside a disclosure as its result arrives.
const inspected = new Set<string>()
const blocks = computed<ReturnType<typeof transcriptBlocks>>((previous) =>
  transcriptBlocks(rows.value, inspected, previous),
)
function inspect(key: string) {
  inspected.add(key)
}
function forget(key: string) {
  inspected.delete(key)
}

/** A line of what the agent did, as against what somebody said. */
const isLog = ({ entry }: ConversationRow) =>
  entry.kind === 'tool' || entry.kind === 'result' || (entry.kind === 'subagent' && !entry.text)
const startsTurn = ({ entry }: ConversationRow) => entry.kind === 'user'
const isCall = ({ entry }: ConversationRow) => entry.kind === 'tool' || entry.kind === 'result'

defineExpose({ active: activeSession, branches, find: find.show, jumps, labelFor })
</script>
<template>
  <div
    ref="root"
    class="transcript-conversation"
    :class="{ 'transcript-from-end': fromEnd, 'transcript-opening': filling }"
    data-conversation
  >
    <FindBar
      v-if="finding"
      ref="bar"
      :at="at"
      :enter="-1"
      :model-value="input"
      :none="t('transcript.findNone')"
      :notice="notice"
      :placeholder="t('transcript.findHint')"
      :region="t('transcript.find')"
      :searching="searching"
      :total="total"
      @close="close"
      @step="step"
      @update:model-value="type"
    />
    <div
      ref="feed"
      class="transcript-feed"
      role="region"
      tabindex="0"
      :aria-label="t('transcript.history')"
      data-conversation-feed
      data-overlay-scroller
      @scroll.passive="scrolled"
    >
      <WaitBlock
        v-if="reading"
        class="transcript-wait"
        form="conversation"
        :class="{ 'transcript-wait-over': entries.length }"
        :shown="waitSeen"
        announced
      />
      <p
        v-else-if="standIn"
        role="status"
      >
        {{ t(`transcript.${standIn}`) }}
      </p>
      <div
        v-if="hasEarlier"
        class="transcript-earlier"
      >
        <WaitBlock
          v-if="prepending"
          form="value"
          :shown="waitSeen"
          announced
        />
        <VButton
          v-else-if="paused && !failed"
          size="inline"
          variant="text"
          :disabled="busy"
          @click="readEarlier"
          >{{ t('transcript.loadEarlier') }}</VButton
        >
      </div>
      <ol
        v-if="entries.length"
        ref="list"
        class="transcript-list"
      >
        <template
          v-for="block in blocks"
          :key="block.key"
        >
          <TranscriptRun
            v-if="'members' in block"
            class="transcript-log"
            :group="block"
            :target="target"
            @child="(target, trigger) => emit('child', target, trigger)"
          />
          <TranscriptCall
            v-else-if="isCall(block)"
            class="transcript-log"
            :row="block"
            :target="target"
            @inspect="inspect(block.key)"
            @vue:unmounted="forget(block.key)"
          />
          <TranscriptMessage
            v-else
            :class="{ 'transcript-log': isLog(block), 'transcript-turn': startsTurn(block) }"
            :row="block"
            :target="target"
            :opened="isOpened(block)"
            @inspect="inspect(block.key)"
            @vue:unmounted="forget(block.key)"
            @child="(target, trigger) => emit('child', target, trigger)"
          />
        </template>
      </ol>
    </div>
    <ReplyRail
      v-if="marks.length && !reading"
      class="transcript-rail"
      :marks="marks"
      @visit="visitReply"
    />
    <div class="transcript-status">
      <SessionActivity
        v-if="doing"
        role="status"
        :doing="doing"
        :tool="tool"
      />
      <span
        v-else-if="agentAtWork"
        class="transcript-live"
        role="status"
      >
        <VIcon
          name="more"
          :size="16"
        />{{ t('transcript.agentAtWork') }}
      </span>
      <span
        v-if="currentDescription"
        v-tooltip.clipped="currentDescription"
        class="transcript-command one-line"
        >{{ currentDescription }}</span
      >
      <span
        v-if="failed && state === 'ready'"
        role="status"
        >{{ t('transcript.refreshFailed') }}</span
      >
      <VButton
        v-if="failed"
        variant="text"
        size="compact"
        :disabled="busy"
        @click="read(failed)"
        >{{ t('platform.actions.retry') }}</VButton
      >
      <VButton
        v-if="!failed && (state === 'reset' || state === 'unavailable')"
        variant="text"
        size="compact"
        :disabled="busy"
        @click="read('latest')"
        >{{ t('transcript.reload') }}</VButton
      >
      <span
        v-if="skipped"
        role="note"
        class="transcript-gap"
      >
        {{ t('transcript.skipped', { count: skipped }, skipped) }}
      </span>
      <VButton
        v-if="canJump"
        v-tooltip.name="jumpLabel"
        class="transcript-latest"
        variant="secondary"
        size="compact"
        :aria-label="jumpLabel"
        icon
        @click="showLatest"
      >
        <VIcon
          name="chevron-down"
          :size="16"
        />
        <span
          v-if="unread"
          class="transcript-unread"
          aria-hidden="true"
          >{{ unread }}</span
        >
      </VButton>
    </div>
  </div>
</template>
<style scoped>
/* A length, so its `cqi` is counted from the panel and not from a box inside a message. */
@property --transcript-table-reach {
  syntax: '<length>';
  inherits: true;
  initial-value: 0;
}

.transcript-conversation {
  --space-transcript-inset: max(
    var(--size-page-inset),
    calc((100cqi - var(--size-reading-column)) / 2)
  );
  --find-bar-top: var(--space-2);
  --find-bar-end: calc(var(--size-scrollbar) + var(--space-2));

  position: relative;
  display: grid;
  grid-template-rows: minmax(0, max-content) auto;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  min-width: 0;
  min-height: 0;
  container-type: inline-size;
}

/* The newest page can be a few lines, its calls folded into one. From the top of the room the
   page before it moved them down as it came; from the foot it fills the room above. */
.transcript-from-end {
  align-content: end;
}

/* While it fills, the log is measured against the whole of its room. */
.transcript-opening {
  grid-template-rows: minmax(0, 1fr) auto;
}

.transcript-feed {
  /* Keep the offscreen labels of tool rows inside this scroller. */
  position: relative;
  grid-row: 1;
  min-width: 0;
  min-height: 0;
  padding: var(--space-3) var(--space-transcript-inset) var(--space-5);
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  scroll-padding-block: var(--space-2);
  overflow-anchor: none;

  /* Inside its edges: the frame round it clips what stands past them, which left of the ring two
     lines, over and under the conversation. */
  &:focus-visible {
    outline-offset: calc(-1 * var(--size-focus-ring));
  }
}

/* While the log fills its room, the outline of what is coming lies over the place it fills. */
.transcript-wait-over {
  position: absolute;
  inset: var(--space-3) var(--space-transcript-inset) auto;
}

/* What is before the log has its room from the start: coming with the log, it pushed the end the
   conversation had been put at out of sight, and what was said next was not followed. */
.transcript-opening :is(.transcript-list, .transcript-earlier) {
  visibility: hidden;
}

/* What is before the oldest entry loaded: its place stands as long as there is any, so neither
   the sign of a read nor the button lies over a message or moves one. */
.transcript-earlier {
  display: grid;
  place-content: center;
  block-size: var(--size-control-inline);
  margin-block-end: var(--space-3);
}

/* A line of the time a message says under the pointer stands in the room after it, and keeps a
   step from what comes next: with no more than its own height there it read as that entry's. */
.transcript-list {
  --space-entries: var(--space-6);

  /* A table wider than the text runs on into the margin past its end, clear of the panel's edge,
     and no further than the column a page of figures takes. */
  --transcript-table-reach: clamp(
    0px,
    var(--space-transcript-inset) - var(--space-12),
    (var(--size-page-column) - var(--size-reading-column)) / 2
  );

  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-entries);
  padding: 0;
  margin: 0;
  list-style: none;
}

/* Lines of the log stand closer to one another than to what was said round them, and what the
   person said stands further from both, since a turn of the conversation starts there. */
.transcript-list > .transcript-log + .transcript-log {
  margin-block-start: calc(var(--space-2) - var(--space-entries));
}

.transcript-list > .transcript-turn {
  margin-block-end: calc(var(--space-8) - var(--space-entries));

  &:not(:first-child) {
    margin-block-start: calc(var(--space-8) - var(--space-entries));
  }
}

/* The rail stands in the margin beside the column, so it needs one as wide as itself. */
.transcript-rail {
  position: absolute;
  inset-block-start: 50%;
  inset-inline-start: var(--space-2);
  display: none;
  translate: 0 -50%;
}

@container (width >= 784px) {
  .transcript-rail {
    display: flex;
  }
}

.transcript-live {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
}

/* Over the middle of the log, off its foot: in the foot's own line the button made the line
   taller, and the log moved each time the button came and went. */
.transcript-latest {
  position: absolute;
  inset-block-end: calc(100% + var(--space-2));
  inset-inline-start: 50%;
  border-radius: 50%;
  box-shadow: 0 0 0 var(--space-1) var(--color-canvas);
  translate: -50% 0;
}

.transcript-unread {
  position: absolute;
  inset-block-start: calc(-1 * var(--space-1));
  inset-inline-end: calc(-1 * var(--space-1));
  padding-inline: var(--space-1);
  color: var(--color-surface-sheet);
  font: var(--font-detail);
  background: var(--color-text);
  border-radius: var(--radius-control);
}

.transcript-command {
  flex: 1 1 20ch;
  color: var(--color-text);
}

.transcript-gap {
  margin-inline-start: auto;
}

/* The foot keeps one line's room whatever stands in it, or nothing: the log over it does not
   move for a state that comes or goes. */
.transcript-status {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  grid-row: 2;
  gap: var(--space-2);
  align-items: center;
  min-block-size: calc(1lh + var(--space-2) + var(--space-3));
  padding: var(--space-2) var(--space-transcript-inset) var(--space-3);
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
