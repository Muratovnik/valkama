<script setup lang="ts">
/**
 * One page of the transcript. Each data-transcript-entry identifies a row in this page only.
 * The header lets the reader move to a loaded message or failed tool and back to the row
 * at the reading edge, without expanding details, changing the order or losing a parent page.
 */
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import TranscriptChildren from '@/features/session-open/TranscriptChildren.vue'
import TranscriptRow from '@/features/session-open/TranscriptRow.vue'
import { useTranscriptHistory } from '@/features/session-open/useTranscriptHistory.ts'
import { useTranscriptJumps } from '@/features/session-open/useTranscriptJumps.ts'

import type { TranscriptEntry, TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{ active: boolean; target: TranscriptTarget }>()
const emit = defineEmits<{ child: [target: TranscriptTarget, trigger: HTMLElement] }>()
const { t } = useI18n()
const feed = useTemplateRef<HTMLElement>('feed')
const {
  entries,
  live,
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

// Results and their calls can appear on different pages, out of order. An ambiguous id
// cannot supply either a tool name or a status, even when two rows are adjacent.
const pairs = computed(() => {
  const calls = new Map<string, TranscriptEntry | null>()
  const results = new Map<string, TranscriptEntry | null>()
  for (const row of entries.value) {
    if (!row.pair_id || (row.kind !== 'tool' && row.kind !== 'result')) continue
    const index = row.kind === 'tool' ? calls : results
    index.set(row.pair_id, index.has(row.pair_id) ? null : row)
  }
  return { calls, results }
})
function partner(entry: TranscriptEntry) {
  const id = entry.pair_id
  if (!id) return null
  const { calls, results } = pairs.value
  if (entry.kind === 'tool' && calls.get(id) === entry) return results.get(id) ?? null
  if (entry.kind === 'result' && results.get(id) === entry) return calls.get(id) ?? null
  return null
}

const activeSession = computed(() => state.value === 'ready' && live.value && !failed.value)

defineExpose({ jumps })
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
          :partner="partner(entry)"
          :previous="entries[index - 1]"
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
    <TranscriptChildren
      :entries="entries"
      @child="(target, trigger) => emit('child', target, trigger)"
    />
    <div
      v-if="
        activeSession ||
        hasNewer ||
        unread ||
        skipped ||
        failed ||
        state === 'reset' ||
        state === 'unavailable'
      "
      class="transcript-status"
    >
      <span
        v-if="activeSession && !hasNewer"
        class="transcript-live"
        role="status"
      >
        <VIcon
          name="more"
          :size="16"
        />{{ t('transcript.active') }}
      </span>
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
  grid-template-rows: minmax(0, 1fr) auto auto;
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

.transcript-live {
  display: inline-flex;
  gap: var(--space-1);
  align-items: center;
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
