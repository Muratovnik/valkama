<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import TranscriptRow from '@/features/session-open/TranscriptRow.vue'
import { useTranscriptHistory } from '@/features/session-open/useTranscriptHistory.ts'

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
  before,
  unread,
  skipped,
  live,
  hasNewer,
  busy,
  failed,
  read,
  jump,
  scrolled,
} = useTranscriptHistory(props.target, () => props.active, feed)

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
      <VButton
        v-if="before && state === 'ready'"
        variant="text"
        size="compact"
        :disabled="busy"
        @click="read('earlier')"
        >{{ t('transcript.earlier') }}</VButton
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
          v-for="entry in entries"
          :key="entry.id"
          :entry="entry"
          :tool-name="resultTool(entry)"
          :target="target"
          @child="(target, trigger) => emit('child', target, trigger)"
        />
      </ol>
    </div>
    <div
      v-if="
        live ||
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
        v-if="failed && state === 'ready'"
        role="status"
        >{{ t('transcript.refreshFailed') }}</span
      >
      <span v-else-if="hasNewer && unread === 0">{{ t('transcript.loading') }}</span>
      <span v-else-if="live && state === 'ready'">{{ t('transcript.live') }}</span>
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
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  gap: var(--space-3);
  min-width: 0;
  min-height: 0;
}

.transcript-feed {
  min-width: 0;
  min-height: 0;
  padding: var(--space-1);
  overflow: auto;
  overflow-anchor: none;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
}

.transcript-list {
  padding: 0;
  margin: 0;
  list-style: none;
}

.transcript-status {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  padding-inline: var(--space-1);
  color: var(--color-text-muted);
  font: var(--font-note);
}
</style>
