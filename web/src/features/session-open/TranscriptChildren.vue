<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import TranscriptBranchActivity from '@/features/session-open/TranscriptBranchActivity.vue'
import type { transcriptBranches } from '@/features/session-open/transcriptBranches.ts'

import type { TranscriptChild, TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { distinctIdLabels, sessionStart } from '@/shared/lib/actor.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  branches: ReturnType<typeof transcriptBranches>
  active?: boolean
}>()
const emit = defineEmits<{ child: [target: TranscriptTarget, trigger: HTMLElement] }>()
const { t, d } = useI18n()
const expanded = ref(false)
const chevron = computed(() => (expanded.value ? 'chevron-down' : 'chevron-right'))

const rows = computed(() => {
  const all = [...props.branches]
  const label = distinctIdLabels(
    all.map(([, row]) => row.target.agent_id),
    sessionStart,
  )
  return all.map(([key, row]) => {
    const id = row.target.agent_id
    const visibleId = label(id)
    return { ...row, key, visibleId, hiddenId: visibleId === id ? undefined : id }
  })
})

const ended = computed(() => rows.value.filter((row) => row.ended_at).length)
function when(row: TranscriptChild) {
  const at = Date.parse(row.ended_at ?? row.last_activity_at ?? '')
  if (!Number.isFinite(at)) return t('transcript.unknown')
  return t(row.ended_at ? 'transcript.ended' : 'transcript.lastSeen', { time: d(at, 'activity') })
}
function show(target: TranscriptTarget, event: MouseEvent) {
  if (event.currentTarget instanceof HTMLElement) emit('child', target, event.currentTarget)
}
</script>

<template>
  <VDisclosure
    v-if="rows.length"
    v-model:open="expanded"
    class="transcript-children"
    :class="{ 'children-expanded': expanded }"
  >
    <template #trigger="{ bodyId }">
      <VButton
        size="compact"
        :aria-controls="bodyId"
      >
        <VIcon
          name="agent"
          :size="16"
        />
        {{ t('transcript.children', { count: rows.length }) }}
        <VIcon
          :name="chevron"
          :size="16"
        />
      </VButton>
    </template>
    <nav
      v-if="expanded"
      class="child-list"
      :aria-label="t('transcript.children', { count: rows.length })"
    >
      <span
        v-if="ended"
        class="child-time"
        >{{ t('transcript.finishedCount', { count: ended }) }}</span
      >
      <VButton
        v-for="row in rows"
        :key="row.key"
        v-tooltip.detail="row.hiddenId"
        class="child-row"
        variant="text"
        size="compact"
        flush
        @click="show(row.target, $event)"
      >
        <VIcon
          name="message-square"
          :size="16"
        />
        <span class="child-description">
          <span class="child-label">{{ row.label || t('transcript.subagent') }}</span>
          <span class="child-id">{{ row.visibleId }}</span>
          <span class="child-time">{{ when(row) }}</span>
          <TranscriptBranchActivity
            v-if="row.recorded && !row.target.via"
            :active="active"
            :child="row"
          />
        </span>
      </VButton>
    </nav>
  </VDisclosure>
</template>

<style scoped>
.transcript-children {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  grid-template-columns: minmax(0, 1fr);
  min-height: 0;
  padding: var(--space-2) var(--space-transcript-inset);
  border-block-start: 1px solid var(--color-rule);
}

.children-expanded {
  background: var(--color-surface-muted);
}

.child-list {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  max-block-size: 100%;
  overflow: auto;
  overscroll-behavior: contain;
  scroll-padding-block: var(--space-1);
}

.child-row {
  justify-content: start;
  padding-inline-start: var(--space-3);
  text-align: start;
  white-space: normal;
}

/* The scroller clips an outer ring on both sides and below the last agent on return. */
.child-list .child-row:focus-visible {
  outline-offset: calc(-1 * var(--size-focus-ring));
}

.child-description {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
  align-items: baseline;
  min-width: 0;
  padding-block: var(--space-1);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.child-label {
  color: var(--color-text);
  font: var(--font-name);
}

.child-id {
  font-family: var(--font-family-mono);
}

.child-time {
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
