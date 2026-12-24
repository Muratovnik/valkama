<script setup lang="ts">
/**
 * The agents a conversation launched, beside it: those at work first, each with what it is doing
 * now, then the finished ones, the latest first. Choosing one opens its own conversation in the
 * same place. An agent another one launched stands under it, where the journals read so far say so.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import TranscriptBranchActivity from '@/features/session-open/TranscriptBranchActivity.vue'
import type { TranscriptBranch } from '@/features/session-open/transcriptBranches.ts'

import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { unnamedAgent } from '@/shared/lib/agentName.ts'
import { agoWords, spanWordsOf } from '@/shared/lib/timeSpan.ts'
import { useMinuteClock } from '@/shared/lib/useMinuteClock.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'
import SessionSign from '@/shared/ui/SessionSign.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const props = defineProps<{
  active: boolean
  branches: ReadonlyMap<string, TranscriptBranch>
}>()
const emit = defineEmits<{ child: [target: TranscriptTarget, trigger: HTMLElement] }>()
const { t } = useI18n()
const moment = useMoment()
const now = useMinuteClock()
const DEEPEST = 3
interface Line {
  depth: number
  row: TranscriptBranch
}

const lastAt = (row: TranscriptBranch) =>
  Date.parse(row.ended_at ?? row.last_activity_at ?? '') || 0

/** Every row of a shelf, each parent before those it launched. */
function ordered(rows: TranscriptBranch[], all: readonly TranscriptBranch[]): Line[] {
  const ids = new Set(all.map(({ target }) => target.agent_id))
  const isChild = ({ target }: TranscriptBranch) => ids.has(target.session_id)
  const under = (parent: string, depth: number): Line[] =>
    all
      .filter(({ target }) => target.session_id === parent && target.agent_id !== parent)
      .flatMap((row) => listed(row, depth))
  const listed = (row: TranscriptBranch, depth: number): Line[] => [
    { row, depth: Math.min(depth, DEEPEST) },
    ...(depth < all.length ? under(row.target.agent_id, depth + 1) : []),
  ]
  return rows.filter((row) => !isChild(row)).flatMap((row) => listed(row, 0))
}

const shelves = computed(() => {
  const all = [...props.branches.values()].sort((a, b) => lastAt(b) - lastAt(a))
  return [
    { key: 'running', rows: all.filter((row) => row.running) },
    { key: 'finished', rows: all.filter((row) => !row.running) },
  ].flatMap(({ key, rows }) => {
    const lines = ordered(rows, all).map(({ depth, row }) => {
      const at = lastAt(row)
      return {
        ...row,
        depth,
        key: `${row.target.session_id}/${row.target.agent_id}`,
        name: row.label || unnamedAgent(row.target.agent_id ?? '', t),
        age: at ? agoWords(at, now.value, spanWordsOf(t)) : '',
        when: at ? moment(at) : t('transcript.unknown'),
      }
    })
    return lines.length
      ? [{ key, lines, title: t(`transcript.${key}`, { count: rows.length }) }]
      : []
  })
})
const indent = (depth: number) => ({ '--agent-depth': depth })
function show(target: TranscriptTarget, event: MouseEvent) {
  if (event.currentTarget instanceof HTMLElement) emit('child', target, event.currentTarget)
}
</script>

<template>
  <div class="conversation-agents">
    <section
      v-for="shelf in shelves"
      :key="shelf.key"
      class="agent-shelf"
      :aria-label="shelf.title"
    >
      <h4 class="agent-shelf-title">{{ shelf.title }}</h4>
      <ul class="agent-list">
        <li
          v-for="row in shelf.lines"
          :key="row.key"
          class="agent-item"
          :style="indent(row.depth)"
        >
          <button
            type="button"
            class="agent-row"
            @click="show(row.target, $event)"
          >
            <span class="agent-name">{{ row.name }}</span>
            <span class="agent-end">
              <SessionSign
                v-if="row.running"
                sign="working"
                :size="16"
              />
              <time
                v-if="row.age"
                v-tooltip.detail="row.when"
                >{{ row.age }}</time
              >
            </span>
            <TranscriptBranchActivity
              v-if="row.running && !row.target.via"
              class="agent-doing"
              :active="active"
              :child="row"
            />
          </button>
        </li>
      </ul>
    </section>
    <p
      v-if="!shelves.length"
      class="agent-none"
    >
      {{ t('transcript.noAgents') }}
    </p>
  </div>
</template>

<style scoped>
.conversation-agents {
  position: relative;
  display: grid;
  gap: var(--space-6);
  align-content: start;
  min-height: 0;
  padding: var(--space-2) var(--space-3) var(--space-6);
  overflow: auto;
  overscroll-behavior: contain;
}

.agent-shelf {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
}

.agent-shelf-title {
  padding-inline: var(--space-2);
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.agent-list {
  display: grid;
  gap: var(--space-half);
  padding: 0;
  margin: 0;
  list-style: none;
}

.agent-item {
  --agent-depth: 0;

  min-width: 0;
  padding-inline-start: calc(var(--agent-depth) * var(--space-5));
}

.agent-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--space-half) var(--space-3);
  align-items: baseline;
  inline-size: 100%;
  min-block-size: var(--size-control-target);
  padding: var(--space-2);
  border: 0;
  color: var(--color-text);
  font: var(--font-detail);
  text-align: start;
  overflow-wrap: anywhere;
  background: none;
  border-radius: var(--radius-control);
  cursor: pointer;

  &:hover {
    background: var(--color-surface-hover);
  }

  &:focus-visible {
    outline-offset: calc(-1 * var(--size-focus-ring));
  }
}

.agent-end {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  color: var(--color-text-muted);
}

.agent-doing {
  grid-column: 1 / -1;
}

.agent-none {
  padding-inline: var(--space-2);
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
