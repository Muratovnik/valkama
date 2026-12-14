<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import TranscriptBranchActivity from '@/features/session-open/TranscriptBranchActivity.vue'

import type {
  TranscriptChild,
  TranscriptEntry,
  TranscriptTarget,
} from '@/shared/api/sessionTranscriptApi.ts'
import { distinctIdLabels, sessionStart } from '@/shared/lib/actor.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  children: readonly TranscriptChild[]
  entries: readonly TranscriptEntry[]
  active?: boolean
}>()
const emit = defineEmits<{ child: [target: TranscriptTarget, trigger: HTMLElement] }>()
const { t, d } = useI18n()
const expanded = ref(false)

// A journal can name a child that never sent a hook. Preserve the verified route
// from that entry, including every ancestor, until the page leaves the reader.
const rows = computed(() => {
  const found = new Map(props.children.map((child) => [child.target.agent_id, child]))
  for (const { child, name = '', at = null } of props.entries) {
    if (!child?.agent_id || found.has(child.agent_id)) continue
    found.set(child.agent_id, {
      target: { ...child, agent_id: child.agent_id },
      label: name,
      last_activity_at: at,
      ended_at: null,
    })
  }
  const label = distinctIdLabels(found.keys(), sessionStart)
  return [...found.values()].map((row) => {
    const id = row.target.agent_id
    const visibleId = label(id)
    return { ...row, visibleId, hiddenId: visibleId === id ? undefined : id }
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
  >
    <template #summary>
      <span>{{ t('transcript.children', { count: rows.length }) }}</span>
      <span v-if="ended">{{ t('transcript.finishedCount', { count: ended }) }}</span>
    </template>
    <nav
      v-if="expanded"
      class="child-list"
      :aria-label="t('transcript.children', { count: rows.length })"
    >
      <VButton
        v-for="row in rows"
        :key="row.target.agent_id"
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
            v-if="!row.target.via"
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
  grid-template-columns: minmax(0, 1fr);
  min-height: 0;
  padding: var(--space-2) var(--space-dialog-inset);
  overflow: auto;
  overscroll-behavior: contain;
}

.child-list {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  margin-inline-start: var(--space-2);
}

.child-row {
  justify-content: start;
  padding-inline-start: var(--space-3);
  text-align: start;
  white-space: normal;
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
  font: var(--font-field-label);
}

.child-id {
  font-family: var(--font-family-mono);
}

.child-time {
  color: var(--color-text-muted);
  font: var(--font-note);
}
</style>
