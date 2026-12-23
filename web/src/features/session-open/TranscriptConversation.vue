<script setup lang="ts">
/**
 * One page of the transcript. Each data-transcript-entry identifies a row in this page only.
 * A data-transcript-group marks a foldable run. Its entries remain searchable when folded.
 * The header lets the reader move to a loaded message or failed tool and back to the row
 * at the reading edge, without expanding details, changing the order or losing a parent page.
 */
import { computed, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import SessionActivity from '@/features/session-open/SessionActivity.vue'
import { branchKey, transcriptBranches } from '@/features/session-open/transcriptBranches.ts'
import TranscriptChildren from '@/features/session-open/TranscriptChildren.vue'
import TranscriptRow from '@/features/session-open/TranscriptRow.vue'
import { transcriptBlocks, transcriptRows } from '@/features/session-open/transcriptRows.ts'
import { useTranscriptHistory } from '@/features/session-open/useTranscriptHistory.ts'
import { useTranscriptJumps } from '@/features/session-open/useTranscriptJumps.ts'

import type { TranscriptEntry, TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { conversationName } from '@/shared/lib/actor.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import { useTranscriptOpening } from '@/shared/lib/sessionReading.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{ active: boolean; target: TranscriptTarget }>()
const emit = defineEmits<{
  child: [target: TranscriptTarget, trigger: HTMLElement]
  named: [name: string]
}>()
const { t } = useI18n()
const feed = useTemplateRef<HTMLElement>('feed')
const list = useTemplateRef<HTMLOListElement>('list')
const {
  entries,
  live,
  current,
  tool,
  children,
  name,
  state,
  verifiedOnly,
  prepending,
  manualHistory,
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

/** Whatever opened it, the conversation goes by the name its session has now. */
watch(name, (now) => {
  if (now)
    emit(
      'named',
      conversationName({ ...now, client: props.target.client, session: props.target.session_id }),
    )
})

const reader = useTranscriptOpening()
const activeSession = computed(
  () => props.active && live.value && state.value === 'ready' && !failed.value,
)
const turn = computed(() =>
  activeSession.value && !props.target.agent_id && !props.target.via
    ? reader.turn(props.target.session_id)
    : undefined,
)
const currentDescription = computed(() => {
  const call = tool.value
  const session = turn.value
  return session?.state === 'working' && call && call.at >= Date.parse(session.since)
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
const jumps = useTranscriptJumps(feed, entries, t, rememberReading)

const branches = computed(() => transcriptBranches(children.value, entries.value))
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

defineExpose({ jumps, labelFor })
</script>
<template>
  <div class="transcript-conversation">
    <div
      ref="feed"
      class="transcript-feed"
      role="region"
      tabindex="0"
      :aria-label="t('transcript.history')"
      data-overlay-scroller
      @scroll.passive="scrolled"
    >
      <p
        v-if="state !== 'ready'"
        role="status"
      >
        {{ t(`transcript.${state}`) }}
      </p>
      <p
        v-else-if="verifiedOnly"
        role="status"
      >
        {{ t('transcript.verifiedOnly') }}
      </p>
      <p
        v-else-if="!entries.length"
        role="status"
      >
        {{ t('transcript.empty') }}
      </p>
      <VButton
        v-if="manualHistory && !failed"
        size="inline"
        variant="text"
        :disabled="busy"
        @click="read('earlier')"
        >{{ t('transcript.loadEarlier') }}</VButton
      >
      <ol
        v-if="entries.length"
        ref="list"
        class="transcript-list"
      >
        <template
          v-for="block in blocks"
          :key="block.key"
        >
          <li
            v-if="'members' in block"
            class="transcript-log"
            tabindex="-1"
            :data-transcript-group="block.key"
          >
            <VDisclosure class="transcript-group">
              <template #summary>
                <span>{{ t(`transcript.${block.kind}`, { count: block.members.length }) }}</span>
                <span
                  v-if="block.names"
                  class="transcript-names"
                  >{{ block.names }}</span
                >
              </template>
              <ol class="transcript-members">
                <TranscriptRow
                  v-for="member in block.members"
                  :key="member.key"
                  :class="{ 'transcript-log': member.callNumber }"
                  :entry="member.entry"
                  :call-number="member.callNumber"
                  :result="member.result"
                  :repeat-time="member.repeatTime"
                  :same-day="member.sameDay"
                  :target="target"
                  @child="(target, trigger) => emit('child', target, trigger)"
                />
              </ol>
            </VDisclosure>
          </li>
          <TranscriptRow
            v-else
            :class="{ 'transcript-log': block.callNumber }"
            :entry="block.entry"
            :call-number="block.callNumber"
            :result="block.result"
            :waiting="block.waiting"
            :repeat-time="block.repeatTime"
            :same-day="block.sameDay"
            :target="target"
            @inspect="inspect(block.key)"
            @vue:unmounted="forget(block.key)"
            @child="(target, trigger) => emit('child', target, trigger)"
          />
        </template>
      </ol>
    </div>
    <TranscriptChildren
      :active="activeSession"
      :branches="branches"
      @child="(target, trigger) => emit('child', target, trigger)"
    />
    <small
      v-if="prepending"
      class="transcript-progress"
      role="status"
      >{{ t('transcript.earlier') }}</small
    >
    <div
      v-if="
        activeSession ||
        hasNewer ||
        canJump ||
        skipped ||
        failed ||
        state === 'reset' ||
        state === 'unavailable'
      "
      class="transcript-status"
    >
      <SessionActivity
        v-if="turn"
        role="status"
        :turn="turn"
        :tool="tool"
      />
      <span
        v-else-if="activeSession && !hasNewer"
        class="transcript-live"
        role="status"
      >
        <VIcon
          name="more"
          :size="16"
        />{{ t('transcript.active') }}
      </span>
      <span
        v-if="currentDescription"
        class="transcript-command"
        >{{ currentDescription }}</span
      >
      <span
        v-if="failed && state === 'ready'"
        role="status"
        >{{ t('transcript.refreshFailed') }}</span
      >
      <span v-else-if="hasNewer && unread === 0">{{ t('transcript.loading') }}</span>
      <VButton
        v-if="failed"
        variant="text"
        size="compact"
        :disabled="busy"
        @click="read(failed)"
        >{{ t('transcript.retry') }}</VButton
      >
      <VButton
        v-if="!failed && (state === 'reset' || state === 'unavailable')"
        variant="text"
        size="compact"
        :disabled="busy"
        @click="read('latest')"
        >{{ t('transcript.reload') }}</VButton
      >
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
      <span
        v-if="skipped"
        role="note"
        class="transcript-gap"
      >
        <VIcon
          name="alert"
          :size="16"
        />
        {{ t('transcript.skipped', { count: skipped }) }}
      </span>
    </div>
  </div>
</template>
<style scoped>
.transcript-conversation {
  position: relative;
  display: grid;
  grid-template-rows: minmax(0, max-content) fit-content(32%) auto;
  grid-template-columns: minmax(0, 1fr);
  align-content: start;
  min-width: 0;
  min-height: 0;
}

.transcript-feed {
  /* Keep the offscreen labels of tool rows inside this scroller. */
  position: relative;
  grid-row: 1;
  min-width: 0;
  min-height: 0;
  padding: var(--space-3) var(--space-transcript-inset);
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  scroll-padding-block: var(--space-2);
  overflow-anchor: none;
}

.transcript-list,
.transcript-members {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-2);
  padding: 0;
  margin: 0;
  list-style: none;
}

.transcript-group {
  --font-disclosure: var(--font-detail);

  grid-template-columns: minmax(0, 1fr);
}

.transcript-names {
  color: var(--color-text-muted);
}

.transcript-members {
  gap: var(--space-1);
  padding-inline-start: var(--space-6);
}

/* Lines of the log follow one another with no gap, so a run of calls takes less of the
   page than the answer under it. The gap stays between the run and the messages round it. */
.transcript-list > .transcript-log + .transcript-log {
  margin-block-start: calc(-1 * var(--space-2));
}

.transcript-members > .transcript-log + .transcript-log {
  margin-block-start: calc(-1 * var(--space-1));
}

.transcript-progress {
  position: absolute;
  inset-block-start: var(--space-1);
  justify-self: center;
  padding: var(--space-1) var(--space-3);
  color: var(--color-text-muted);
  font: var(--font-detail);
  background: var(--color-surface-sheet);
  border-radius: var(--radius-control);
  pointer-events: none;
}

.transcript-live,
.transcript-gap {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
}

.transcript-latest {
  position: relative;
  margin-inline-start: auto;
  border-radius: 50%;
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
  position: relative;
  flex: 1 1 20ch;
  min-width: 0;
  max-height: 3lh;
  color: var(--color-text);
  font: var(--font-detail);
  overflow-wrap: anywhere;
  overflow: auto;
}

.transcript-gap {
  margin-inline-start: auto;
  color: var(--color-warning);
}

.transcript-status {
  display: flex;
  flex-wrap: wrap;
  grid-row: 3;
  gap: var(--space-2);
  align-items: center;
  padding: 0 var(--space-transcript-inset) var(--space-3);
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
