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
</script>

<template>
  <div
    v-if="waiting || rows.length"
    class="session-usage"
    :class="{ 'is-waiting': waiting && !rows.length }"
  >
    <p
      v-for="row in rows"
      :key="row.key"
      class="session-usage-row"
    >
      <span class="session-usage-label">{{ row.label }}</span>
      <UsageFacts
        class="session-usage-facts"
        :facts="row.facts"
        columns
      />
    </p>
    <ScreenLink
      v-if="timeline"
      class="session-timeline"
      :href="timeline"
      >{{ t('analytics.timeline.section') }}</ScreenLink
    >
  </div>
  <McpUsageNote
    v-if="session?.mcp?.writes"
    dimension="executor"
    :counts="session.mcp"
    :measured="saysAnything({ ...session, seconds: session.agent_seconds })"
    :value="session.session_id"
  />
</template>

<style scoped>
/* The columns are the group's, so its figures stand over its agents' figures. */
.session-usage {
  display: grid;
  grid-template-columns: subgrid;
  grid-column: 1 / -1;
  row-gap: var(--space-2);
  color: var(--color-text-muted);
  font: var(--font-detail);

  &.is-waiting {
    /* The three totals and the timeline link arrive with the same read. */
    min-height: calc(4lh + 3 * var(--space-2));
  }
}

.session-usage-row {
  display: grid;
  grid-template-columns: subgrid;
  grid-column: 1 / -1;
  row-gap: var(--space-1);
  align-items: baseline;
  min-width: 0;
  margin: 0;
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
