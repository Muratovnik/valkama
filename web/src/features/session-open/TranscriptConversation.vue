<script setup lang="ts">
/**
 * One page of the transcript. Each data-transcript-entry identifies a row in this page only.
 * The header lets the reader move to a loaded message or failed tool and back to the row
 * at the reading edge, without expanding details, changing the order or losing a parent page.
 */
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import TranscriptRow from '@/features/session-open/TranscriptRow.vue'
import { useTranscriptHistory } from '@/features/session-open/useTranscriptHistory.ts'
import { useTranscriptJumps } from '@/features/session-open/useTranscriptJumps.ts'

import type { TranscriptEntry, TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import VButton from '@/shared/ui/VButton.vue'
const props = defineProps<{ active: boolean; target: TranscriptTarget }>()
const emit = defineEmits<{ child: [target: TranscriptTarget, trigger: HTMLElement] }>()
const { t } = useI18n()
const feed = useTemplateRef<HTMLElement>('feed')
const {
  entries,
  state,
  verifiedOnly,
  prepending,
  unread,
  skipped,
  hasNewer,
  busy,
  failed,
  read,
  jump,
  scrolled,
} = useTranscriptHistory(props.target, () => props.active, feed)

// Each mounted page keeps its own reading position while a child conversation is on top.
const jumps = useTranscriptJumps(feed, entries, t)

// A result can arrive before the reader has paged back to its tool call.
const toolNames = computed(() => {
  const names = new Map<string, string | undefined>()
  for (const row of entries.value) {
    if (row.kind !== 'tool' || !row.pair_id) continue
    names.set(row.pair_id, names.has(row.pair_id) ? undefined : row.name)
  }
  return names
})
function resultTool(entry: TranscriptEntry) {
  return entry.kind === 'result' && entry.pair_id ? toolNames.value.get(entry.pair_id) : undefined
}
// Only the call immediately above the result can stand in for its name.
function followsCall(entry: TranscriptEntry, index: number) {
  const previous = entries.value[index - 1]
  return entry.kind === 'result' && previous?.kind === 'tool' && previous.pair_id === entry.pair_id
}

defineExpose({ jumps, isActive: () => props.active })
</script>
<template>
  <div class="transcript-conversation">
    <div
      ref="feed"
      class="transcript-feed"
      role="region"
      tabindex="0"
      :aria-label="t('transcript.history')"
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
      <ol
        v-if="entries.length"
        class="transcript-list"
      >
        <TranscriptRow
          v-for="(entry, index) in entries"
          :key="entry.id"
          tabindex="-1"
          :data-transcript-entry="entry.id"
          :entry="entry"
          :tool-name="resultTool(entry)"
          :follows-call="followsCall(entry, index)"
          :target="target"
          @child="(target, trigger) => emit('child', target, trigger)"
        />
      </ol>
    </div>
    <small
      v-if="prepending"
      class="transcript-progress"
      role="status"
      >{{ t('transcript.earlier') }}</small
    >
    <div
      v-if="hasNewer || unread || skipped || failed || state === 'reset' || state === 'unavailable'"
      class="transcript-status"
    >
      <span
        v-if="failed && state === 'ready'"
        role="status"
        >{{ t('transcript.refreshFailed') }}</span
      >
      <span v-else-if="hasNewer && unread === 0">{{ t('transcript.loading') }}</span>
      <span v-if="skipped">{{ t('transcript.skipped', { count: skipped }) }}</span>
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
        v-if="unread"
        variant="secondary"
        size="compact"
        @click="jump"
        >{{ t('transcript.new', { count: unread }) }} · {{ t('transcript.latest') }}</VButton
      >
    </div>
  </div>
</template>
<style scoped>
.transcript-conversation {
  position: relative;
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  min-height: 0;
}

.transcript-feed {
  min-width: 0;
  min-height: 0;
  padding: var(--space-4) var(--space-dialog-inset);
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  scroll-padding-block: var(--space-2);
  overflow-anchor: none;
}

.transcript-list {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  padding: 0;
  margin: 0;
  list-style: none;
}

.transcript-progress {
  position: absolute;
  inset-block-start: var(--space-1);
  justify-self: center;
  padding: var(--space-1) var(--space-3);
  color: var(--color-text-muted);
  font: var(--font-note);
  background: var(--color-surface-sheet);
  border-radius: var(--radius-control);
  pointer-events: none;
}

.transcript-status {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  padding: var(--space-2) var(--space-dialog-inset) var(--space-3);
  color: var(--color-text-muted);
  font: var(--font-note);
}
</style>
