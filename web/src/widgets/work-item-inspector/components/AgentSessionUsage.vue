<script setup lang="ts">
/**
 * What the session at the head of a group took: all of it, on this item and elsewhere; right
 * under it, in the column of its time and under its own word, how long its agents waited for
 * their own background work after a turn ended, which is not work and is in none of its figures;
 * and of the work what bound to no item at all, which has no card to be read on and stands only
 * here. What the background is, its figure says when pointed at, focused or pressed, as the
 * tab's figures above it do (`WhyWords`).
 *
 * Its three rows hold their room while the read runs, so that the agents under them do not move
 * when it answers: a session that worked says its background even where there was none, «no
 * background», so the background's row is there whatever the answer. A session with no read has
 * no rows, and no zeros. Only a session with no work on no item answers with fewer rows than
 * that room, and its agents move up by the row it does not have.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import McpUsageNote from '@/widgets/work-item-inspector/components/McpUsageNote.vue'
import UsageFacts from '@/widgets/work-item-inspector/components/UsageFacts.vue'
import {
  isEstimated,
  saysAnything,
  useUsageWords,
} from '@/widgets/work-item-inspector/utils/useUsageWords.ts'

import { timelineDays, timelinePageAddress } from '@/shared/api/analyticsAddress.ts'
import type { SessionUsage, UsageLine } from '@/shared/api/planningUsageApi.ts'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import ScreenLink from '@/shared/ui/ScreenLink.vue'

const props = defineProps<{
  failed: boolean
  session: SessionUsage | null
  /** Its read has not answered yet. */
  waiting: boolean
}>()

const { t } = useI18n()
const { background, figures } = useUsageWords()
const { shown, held } = useLoadingPresence(() => props.waiting && !props.session)
// A label with time, tokens and cost. Background has only its label and time.
const placeholders = { session: 4, background: 2, loose: 4 }
// Omit the wait attributes once they no longer describe the row.
const busyMark = computed(() => held.value || undefined)
const hideProgress = computed(() => !shown.value || undefined)
// The numbers, timeline and write count replace the first wait in the same frame.
const visibleSession = computed(() => (held.value ? null : props.session))
const timeline = computed(() => {
  const session = visibleSession.value
  return session
    ? timelinePageAddress(
        { scope: 'session', references: [session.session_id] },
        timelineDays(session.first_at, session.last_at),
      )
    : ''
})

const figuresOf = (line: UsageLine, estimated: boolean) =>
  figures({ ...line, seconds: line.elapsed_seconds }, estimated)

const rows = computed(() => {
  const session = visibleSession.value
  if (!session) return []
  const estimated = isEstimated(session)
  const total = { ...session, seconds: session.elapsed_seconds }
  const loose = session.by_item.find((line) => line.work_item_id === null)
  return [
    ...(saysAnything(total)
      ? [
          {
            key: 'session',
            label: t('workItem.usage.wholeSession'),
            facts: figures(total, estimated),
          },
        ]
      : []),
    ...(saysAnything(total) || background(session)
      ? [
          {
            key: 'background',
            label: t('workItem.usage.background'),
            facts: [
              {
                key: 'background',
                text: background(session) || t('workItem.usage.noBackground'),
                why: t('workItem.usage.backgroundNote'),
              },
            ],
          },
        ]
      : []),
    ...(loose && saysAnything({ ...loose, seconds: loose.elapsed_seconds })
      ? [{ key: 'loose', label: t('workItem.usage.noItem'), facts: figuresOf(loose, estimated) }]
      : []),
  ]
})
const problem = computed(() =>
  t(rows.value.length ? 'workItem.usage.staleSession' : 'workItem.usage.failedSession'),
)
// Placeholders reserve the same columns as readings. A failed read alone has none.
const hasRows = computed(() => held.value || rows.value.length > 0)
</script>

<template>
  <slot :has-rows="hasRows" />
  <div
    v-if="hasRows || failed"
    class="session-usage usage-rows"
    :class="{ 'is-waiting': held }"
    :aria-busy="busyMark"
  >
    <div
      v-if="held"
      class="session-progress usage-rows"
      :aria-hidden="hideProgress"
    >
      <span
        v-for="(cells, line) in placeholders"
        :key="line"
        aria-hidden="true"
        class="session-placeholder usage-row"
      >
        <span
          v-for="cell in cells"
          :key="cell"
          class="session-cell"
        />
      </span>
      <span class="session-reading">{{ t('workItem.usage.readingSession') }}</span>
    </div>
    <span
      v-else-if="failed"
      class="session-problem"
    >
      {{ problem }}
    </span>
    <p
      v-for="row in rows"
      :key="row.key"
      class="session-usage-row usage-row"
    >
      <span class="session-usage-label">{{ row.label }}</span>
      <UsageFacts
        :facts="row.facts"
        columns
        headings
        paired
      />
    </p>
    <ScreenLink
      v-if="timeline"
      class="session-timeline"
      :href="timeline"
      >{{ t('workItem.usage.sessionTimeline') }}</ScreenLink
    >
  </div>
  <McpUsageNote
    v-if="visibleSession?.mcp?.writes"
    scope="session"
    :counts="visibleSession.mcp"
    :measured="saysAnything({ ...visibleSession, seconds: visibleSession.agent_seconds })"
    :value="visibleSession.session_id"
  />
</template>

<style scoped src="@/widgets/work-item-inspector/components/usageRows.css"></style>

<style scoped>
/* The columns are the group's, so its figures stand over its agents' figures. */
.session-usage {
  grid-template-columns: subgrid;
  grid-column: 1 / -1;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.session-progress,
.session-reading,
.session-problem {
  grid-column: 1 / -1;
}

.session-progress {
  grid-template-columns: subgrid;

  &[aria-hidden] {
    visibility: hidden;
  }

  @media (prefers-reduced-motion: no-preference) {
    &:not([aria-hidden]) .session-placeholder {
      animation: reading-session 1.4s ease-in-out infinite alternate;
    }
  }
}

.session-cell {
  display: grid;
  align-items: center;
  block-size: 1lh;

  &::before {
    content: '';
    inline-size: 72%;
    block-size: 0.5lh;
    background: var(--color-surface-active);
    border-radius: var(--radius-control);
  }

  &:first-child::before {
    inline-size: 46%;
  }

  &:nth-child(n + 3)::before {
    justify-self: end;
  }
}

@keyframes reading-session {
  from {
    opacity: 0.4;
  }
}

.session-usage-label {
  color: var(--color-text-tertiary);
}

.session-timeline {
  grid-column: 1 / -1;
  justify-self: start;
}

@container drawer (width < 560px) {
  /* The label sits above its time. Tokens and cost share the opposite edge. */
  .session-usage-row,
  .session-placeholder {
    grid-template-rows: auto auto;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    grid-auto-flow: column;
    column-gap: var(--space-3);
  }
}
</style>
