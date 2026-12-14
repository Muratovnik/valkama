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
import ScreenLink from '@/shared/ui/ScreenLink.vue'

const props = defineProps<{
  failed: boolean
  session: SessionUsage | null
  /** Its read has not answered yet. */
  waiting: boolean
}>()

const { t } = useI18n()
const { background, figures } = useUsageWords()
const timeline = computed(() => {
  const session = props.session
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
  const session = props.session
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
const hasRows = computed(() => props.waiting || rows.value.length > 0)
// There is no live read for a finished row.
const busyMark = computed(() => props.waiting || undefined)
</script>

<template>
  <slot :has-rows="hasRows" />
  <div
    v-if="hasRows || failed"
    class="session-usage usage-rows"
    :class="{ 'is-waiting': waiting && !rows.length }"
    :aria-busy="busyMark"
  >
    <div
      v-if="waiting && !rows.length"
      class="session-progress usage-rows"
    >
      <span>{{ t('workItem.usage.readingSession') }}</span>
      <span
        v-for="line in 3"
        :key="line"
        aria-hidden="true"
        class="session-placeholder"
      />
    </div>
    <span
      v-if="failed"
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
        class="session-usage-facts"
        :facts="row.facts"
        columns
        headings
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
    v-if="session?.mcp?.writes"
    scope="session"
    :counts="session.mcp"
    :measured="saysAnything({ ...session, seconds: session.agent_seconds })"
    :value="session.session_id"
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
.session-problem {
  grid-column: 1 / -1;
}

.session-progress {
  grid-template-rows: repeat(4, 1lh);
  align-items: center;
}

.session-placeholder {
  height: 0.5lh;
  background: var(--color-surface-active);
  border-radius: var(--radius-control);

  &:nth-child(3) {
    width: 72%;
  }

  &:last-child {
    width: 38%;
  }

  @media (prefers-reduced-motion: no-preference) {
    animation: reading-session 1.4s ease-in-out infinite alternate;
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
  .session-usage-label,
  .session-usage-facts {
    grid-column: 1 / -1;
  }
}
</style>
