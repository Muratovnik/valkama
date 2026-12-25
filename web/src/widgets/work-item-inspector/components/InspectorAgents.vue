<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useIntervalFn, useTimestamp } from '@vueuse/core'

import AgentProgress from '@/widgets/work-item-inspector/components/AgentProgress.vue'
import AgentSessionUsage from '@/widgets/work-item-inspector/components/AgentSessionUsage.vue'
import AgentsUsageSummary from '@/widgets/work-item-inspector/components/AgentsUsageSummary.vue'
import InspectorPlanFact from '@/widgets/work-item-inspector/components/InspectorPlanFact.vue'
import InspectorTreeSessions from '@/widgets/work-item-inspector/components/InspectorTreeSessions.vue'
import UsageFacts from '@/widgets/work-item-inspector/components/UsageFacts.vue'
import { agentFacts } from '@/widgets/work-item-inspector/utils/agentFacts.ts'
import type { TimeWords } from '@/widgets/work-item-inspector/utils/agentFacts.ts'
import { agentRowGroups, sessionRoster } from '@/widgets/work-item-inspector/utils/agentUsage.ts'
import { injectInspectorUsage } from '@/widgets/work-item-inspector/utils/useInspectorRecord.ts'
import { useSessionUsage } from '@/widgets/work-item-inspector/utils/useSessionUsage.ts'
import { isEstimated, useUsageWords } from '@/widgets/work-item-inspector/utils/useUsageWords.ts'

import type { WorkItemAgent } from '@/shared/api/planningModel.ts'
import { agentIdStart, unnamedAgent } from '@/shared/lib/agentName.ts'
import { inlineWords, parseRichInline } from '@/shared/lib/richText.ts'
import { useTranscriptOpening } from '@/shared/lib/sessionReading.ts'
import { spanWordsOf } from '@/shared/lib/timeSpan.ts'
import RichText from '@/shared/ui/RichText.vue'
/**
 * Who stands on this item: each agent, what it was started for, the step it holds,
 * what the record shows of its time, and how it is known to be here.
 *
 * Valkama observes agents and does not run them, so a row says what was recorded
 * and nothing about what is happening. It never says «working»: a session row
 * does not prove a process is alive, and an agent cut off by a restart leaves no
 * end. It gives the last sign of activity, and «ended» only with a recorded end.
 *
 * A coordinator holding several items puts its agent on every one of them.
 * Each row gives its own count because the same session can also have exact links.
 *
 * The same grouping keeps names and transcript links stable across Agents and Analytics.
 * Only Analytics reads whole sessions. Direct shares and tree shares are separate scopes.
 */
import SessionLink from '@/shared/ui/SessionLink.vue'
import { vSlashBreaks } from '@/shared/ui/slashBreaks.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const props = defineProps<{ agents: readonly WorkItemAgent[]; analytics?: boolean }>()

const expanded = ref(false)
const { t, d } = useI18n()
const inspector = injectInspectorUsage()
const usage = inspector?.read
const { figures } = useUsageWords()
const { local, open } = useTranscriptOpening()

/**
 * What «3 minutes ago» is measured from. It moves on its own only while a row
 * without an end says how long ago something was; it fetches nothing.
 */
const {
  timestamp: now,
  resume,
  pause,
} = useTimestamp({
  controls: true,
  scheduler: (tick) => useIntervalFn(tick, 30_000, { immediate: false }),
})
watch(
  () => props.agents.some((agent) => agent.ended_at === null),
  (open) => (open ? resume() : pause()),
  { immediate: true },
)
// A live read can bring a row whose activity is newer than the last tick.
watch(
  () => props.agents,
  () => {
    now.value = Date.now()
  },
)

const words = computed<TimeWords>(() => ({
  ...spanWordsOf(t),
  clock: (date) => d(date, 'clock'),
  day: (date) => d(date, 'day'),
  year: (date) => d(date, 'activity'),
}))

function linkWords(agent: WorkItemAgent): string {
  if (agent.link === 'exact') return t('workItem.agents.linkExact')
  const held = agent.coordinator_items ?? 1
  return held > 1
    ? t('workItem.agents.linkAmbiguous', { count: held }, held)
    : t('workItem.agents.linkClaim')
}

/** An agent nobody named: on Agents its role stands before the name, so the id is enough. */
function unnamedTitle(id: string): string {
  if (!id) return ''
  return props.analytics ? unnamedAgent(id, t) : agentIdStart(id)
}

/** The runs the rows name: a goal's own, which the whole read of a goal would widen. */
const spent = computed(() => inspector?.rows.value ?? null)
const estimated = computed(() => Boolean(spent.value && isEstimated(spent.value)))
const timeLabel = (elapsed?: string) => (elapsed ? t('workItem.usage.measuredTime') : undefined)
function elapsedLabel({ ended, elapsed }: ReturnType<typeof agentFacts>) {
  const key = ended ? 'workItem.agents.fromStart' : 'workItem.agents.toLastActivity'
  return t(key, { time: elapsed })
}

const direct = computed(() => agentRowGroups(props.agents, spent.value?.agents ?? []))
const groups = computed(() =>
  direct.value.map((group) => {
    const roster = sessionRoster(group.rows, props.analytics)
    const spends = group.rows.some((row) => row.spent)
    return {
      ...group,
      heading: t(roster.heading),
      shareLabel: props.analytics && spends ? t('workItem.usage.directScope') : undefined,
      rows: roster.rows.map(({ agent, key, spent: run, childId }) => {
        const name = agent?.label === agent?.agent_type ? '' : agent?.label
        const type = agent?.agent_type ? t('workItem.agents.type', { type: agent.agent_type }) : ''
        const link = agent ? linkWords(agent) : ''
        return {
          key,
          agent,
          name,
          type,
          title: name ? inlineWords(parseRichInline(name)) : type || unnamedTitle(childId),
          link,
          childId,
          figures: run ? figures({ ...run }, estimated.value) : [],
          facts: agent ? agentFacts(agent, now.value, words.value) : null,
        }
      }),
    }
  }),
)

const ownKeys = computed(
  () => new Set(direct.value.flatMap((group) => group.rows.map((row) => row.key))),
)
const sessions = useSessionUsage(
  () => (props.analytics && usage ? groups.value.map((group) => group.usageSession) : []),
  () => usage?.version.value ?? 0,
)

type Group = (typeof groups.value)[number]
/** What the group's session took as a whole, once its read has answered. */
const sessionOf = (group: Group) => sessions.answers.value.get(group.usageSession) ?? null
const sessionWaits = (group: Group) => sessions.waiting.value.has(group.usageSession)
const retrySession = (group: Group) => sessions.retry(group.usageSession)
const sessionFailed = (group: Group) => sessions.failed.value.has(group.usageSession)
</script>

<template>
  <div
    class="agents"
    data-hint-walk
  >
    <template v-if="analytics">
      <p
        v-if="inspector?.isContainer.value"
        class="agent-group-link"
      >
        {{ t('workItem.usage.treeScope') }}
      </p>
      <AgentsUsageSummary v-model:expanded="expanded" />
      <InspectorPlanFact :agents="agents" />
    </template>
    <InspectorTreeSessions
      :key="String(analytics)"
      :own-keys="ownKeys"
      :analytics="analytics"
    />
    <div
      v-for="group in groups"
      :key="group.session"
      class="agent-group"
      data-hint-list="rows"
    >
      <div
        v-if="group.session"
        class="agent-group-head"
        :class="{ 'session-summary': analytics }"
      >
        <span class="agent-group-heading">{{ group.heading }}</span>
        <SessionLink
          :session="group.executor?.session ?? group.session"
          :client="group.executor?.family"
          live
        />
      </div>
      <AgentSessionUsage
        v-if="analytics"
        v-slot="{ hasRows }"
        :session="sessionOf(group)"
        :waiting="sessionWaits(group)"
        :failed="sessionFailed(group)"
        @retry="retrySession(group)"
      >
        <div
          v-if="hasRows || group.shareLabel"
          class="agent-columns"
        >
          <span>{{ t('workItem.usage.measuredTime') }}</span>
          <span>{{ t('workItem.usage.tokensLabel') }}</span>
          <span>{{ t('workItem.usage.cost') }}</span>
        </div>
      </AgentSessionUsage>
      <p
        v-if="group.shareLabel"
        class="agent-share"
      >
        {{ group.shareLabel }}
      </p>
      <ul
        v-if="group.rows.length"
        class="agent-list"
        :aria-label="group.shareLabel"
      >
        <li
          v-for="{
            agent,
            childId,
            facts,
            figures: spentFigures,
            key,
            link,
            name,
            title,
            type,
          } in group.rows"
          :key="key"
          class="agent"
        >
          <div class="agent-name">
            <span
              v-if="!analytics && childId"
              class="agent-role"
              >{{ t('workItem.usage.role.subagent') }}</span
            >
            <SessionLink
              v-if="childId"
              class="agent-title"
              :session="agent?.session_id || group.usageSession"
              :agent="childId"
              :client="agent?.executor?.family"
              :name="title"
            />
            <span
              v-else
              v-slash-breaks="title || t('workItem.usage.ownRun')"
              class="agent-title"
            />
          </div>
          <UsageFacts
            v-if="analytics && spentFigures.length"
            class="agent-spent"
            :facts="spentFigures"
            :time-label="timeLabel(facts?.elapsed)"
            columns
            headings
          />
          <template v-if="agent && facts">
            <p
              v-for="step in agent.steps"
              :key="step.id"
              class="agent-step"
            >
              {{ t('workItem.agents.holdsStep') }}
              <RichText
                :source="step.text"
                inline
              />
            </p>
            <AgentProgress
              v-if="open && local() && !agent.ended_at && agent.executor?.family !== 'other'"
              :session="agent.session_id"
              :agent="agent.agent_id"
              :client="agent.executor?.family"
            />
            <p
              v-if="facts.started || facts.ended || facts.activity"
              class="agent-times inline-facts"
            >
              <span
                v-if="facts.started"
                class="agent-fact"
              >
                {{ t('workItem.agents.started') }}
                <time
                  v-tooltip.detail="facts.started.full"
                  :datetime="facts.started.at"
                  >{{ facts.started.text }}</time><template v-if="facts.quiet"
                  >, {{ facts.quiet }}</template
                >
              </span>
              <span
                v-if="facts.ended"
                class="agent-fact"
              >
                {{ t('workItem.agents.ended') }}
                <time
                  v-tooltip.detail="facts.ended.full"
                  :datetime="facts.ended.at"
                  >{{ facts.ended.text }}</time
                >
              </span>
              <span
                v-else-if="facts.activity"
                class="agent-fact"
              >
                {{ t('workItem.agents.lastActivity') }}
                <time
                  v-tooltip.detail="facts.activity.full"
                  :datetime="facts.activity.at"
                  >{{ facts.activity.text }}</time>, {{ facts.ago }}
              </span>
              <span
                v-else
                class="agent-fact"
                >{{ t('workItem.agents.noSignal') }}</span
              >
              <span
                v-if="facts.elapsed"
                class="agent-fact"
                >{{ elapsedLabel(facts) }}</span
              >
            </p>
            <p class="agent-source inline-facts">
              <span
                v-if="name && type"
                class="agent-fact"
                >{{ type }}</span
              >
              <span class="agent-fact">{{ link }}</span>
            </p>
          </template>
          <p
            v-else-if="childId && !analytics"
            class="agent-source"
          >
            {{ t('workItem.agents.spentOnly') }}
          </p>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped src="@/widgets/work-item-inspector/components/inlineFacts.css"></style>

<style scoped>
.agents {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-section-part) var(--size-column-gutter);
  min-width: 0;

  > * {
    grid-column: 1 / -1;
    min-width: 0;
  }
}

/* A session with its figures is a section of the tab, a section's room from what stands over it. */
.agent-group:has(.session-summary) {
  margin-block-start: calc(var(--space-section) - var(--space-section-part));
}

/* Use one set of column widths through the session, run and totals rows. */
.agent-group {
  display: grid;
  grid-template-columns: subgrid;
  row-gap: var(--space-3);
  min-width: 0;

  > * {
    grid-column: 1 / -1;
  }
}

.agent-columns {
  display: none;
  color: var(--color-text-muted);
  font: var(--font-detail);
  text-align: end;
}

.agent-group-head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
  padding: var(--space-1) var(--space-2);
  margin-inline-start: calc(-1 * var(--space-2));
  background: var(--color-surface-muted);
  border-radius: var(--radius-control);
}

.agent-group-heading {
  color: var(--color-text);
  font: var(--font-name);
}

.agent-share {
  margin: var(--space-3) 0 0;
  color: var(--color-text-muted);
  font: var(--font-name);
}

.agent-role,
.agent-group-link {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.agent-role {
  flex: none;
}

.agent-list {
  display: grid;
  grid-template-columns: subgrid;
  row-gap: var(--space-3);
  padding: 0;
  margin: 0;
  list-style: none;
}

.agent {
  display: grid;
  grid-template-columns: subgrid;
  grid-column: 1 / -1;
  row-gap: var(--space-2);
  align-items: baseline;
  min-width: 0;

  & + .agent {
    padding-block-start: calc(var(--space-3) - var(--space-hair));
    border-block-start: 1px solid var(--color-rule);
  }

  > * {
    grid-column: 1 / -1;
  }
}

.agent-name {
  display: flex;
  gap: var(--space-2);
  align-items: flex-start;
  min-width: 0;
  color: var(--color-text);
  font: var(--font-name);
  overflow-wrap: anywhere;

  .agent-title,
  .agent-role {
    min-width: 0;
    padding-block: calc(var(--size-control-inline) / 2 - 0.5lh);
  }
}

/* What it spent, in the quiet ink of the row's facts. */
.agent-spent {
  color: var(--color-text-muted);
  font: var(--font-detail);
}

@container drawer (width >= 560px) {
  .agents {
    grid-template-columns: minmax(0, 1fr) repeat(3, fit-content(22%));
  }

  .agent-columns {
    display: grid;
    grid-template-columns: subgrid;

    :first-child {
      grid-column: 2;
    }
  }

  .agent-name:has(+ .agent-spent) {
    grid-column: 1;
  }

  .agent-spent {
    grid-column: 2 / -1;
  }
}

.agent-step {
  margin: 0;
  color: var(--color-text);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.agent-times,
.agent-source {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.agent-source {
  color: var(--color-text-tertiary);
}
</style>
