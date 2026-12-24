<script setup lang="ts">
/**
 * What the session at the head of a group took: all of it, on this item and elsewhere; right
 * under it, in the column of its time and under its own word, how long its agents waited for
 * their own background work after a turn ended, which is not work and is in none of its figures;
 * and of the work what bound to no item at all, which has no card to be read on and stands only
 * here. What the background is, its figure says when pointed at, focused or pressed, as the
 * tab's figures above it do (`WhyWords`).
 *
 * Its three rows and the line of its links hold their room while the read runs, so that the
 * agents under them do not move when it answers: a session that worked says its background and
 * its work on no item even where there was none of it, «no background» and «none», so each row is
 * there whatever the answer. A session with no read has no rows, and no zeros.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import McpUsageNote from '@/widgets/work-item-inspector/components/McpUsageNote.vue'
import UsageFacts from '@/widgets/work-item-inspector/components/UsageFacts.vue'
import WorkUsageFailure from '@/widgets/work-item-inspector/components/WorkUsageFailure.vue'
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

const emit = defineEmits<{ retry: [] }>()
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
  const worked = saysAnything(total)
  const loose = session.by_item.find((line) => line.work_item_id === null)
  const looseWorked = loose && saysAnything({ ...loose, seconds: loose.elapsed_seconds })
  return [
    ...(worked
      ? [
          {
            key: 'session',
            label: t('workItem.usage.wholeSession'),
            facts: figures(total, estimated),
          },
        ]
      : []),
    ...(worked || background(session)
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
    ...(worked || looseWorked
      ? [
          {
            key: 'loose',
            label: t('workItem.usage.noItem'),
            facts: looseWorked
              ? figuresOf(loose, estimated)
              : [{ key: 'loose', text: t('workItem.usage.noLooseWork') }],
          },
        ]
      : []),
  ]
})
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
        :class="{ 'wait-breath': shown }"
      >
        <span
          v-for="cell in cells"
          :key="cell"
          class="session-cell reading-cell"
        />
      </span>
      <span class="visually-hidden">{{ t('platform.states.loading') }}</span>
    </div>
    <WorkUsageFailure
      v-else-if="failed"
      :stale="!!session"
      session
      @retry="emit('retry')"
    />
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
  </div>
  <p
    v-if="held"
    aria-hidden="true"
    class="session-links"
  >
    <span class="session-links-place" />
  </p>
  <p
    v-else-if="timeline || visibleSession?.mcp?.writes"
    class="session-links"
  >
    <ScreenLink
      v-if="timeline"
      :href="timeline"
      >{{ t('workItem.usage.sessionTimeline') }}</ScreenLink
    >
    <McpUsageNote
      v-if="visibleSession?.mcp?.writes"
      scope="session"
      :counts="visibleSession.mcp"
      :measured="saysAnything({ ...visibleSession, seconds: visibleSession.agent_seconds })"
      :value="visibleSession.session_id"
    />
  </p>
</template>

<style scoped src="@/widgets/work-item-inspector/components/usageRows.css"></style>
<style scoped src="@/widgets/work-item-inspector/components/agentLoading.css"></style>
<style scoped src="@/shared/ui/wait/waitBreath.css"></style>

<style scoped>
/* The columns are the group's, so its figures stand over its agents' figures. */
.session-usage {
  grid-template-columns: subgrid;
  grid-column: 1 / -1;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.session-progress {
  grid-template-columns: subgrid;
  grid-column: 1 / -1;

  &[aria-hidden] {
    visibility: hidden;
  }
}

.session-cell {
  &:first-child::before {
    inline-size: 46%;
  }

  &:nth-child(n + 3)::before {
    justify-self: end;
  }
}

.session-usage-label {
  color: var(--color-text-tertiary);
}

.session-links {
  display: flex;
  flex-wrap: wrap;
  grid-column: 1 / -1;
  gap: var(--space-2) var(--space-5);
  align-items: baseline;
  margin: 0;
  font: var(--font-detail);
}

/* Every session that worked answers with its timeline: the line it stands on is kept for it. */
.session-links-place {
  block-size: 1lh;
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
