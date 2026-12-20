<script setup lang="ts">
/**
 * Analytics separates direct agent shares from the whole tree and whole sessions.
 * Rows by item and rows by role are alternative breakdowns of the same total.
 *
 * Last, what the context of that same work went to (`contextRows`): its first five sources, the
 * rest and what no record explains, each with its share of the work's tokens and its cost, which
 * add up to the head's tokens and cost; a goal's or a stage's with its contents, and its caption
 * says so. A row a turn still running holds tokens of says it is running. While part of the runs
 * is still read again, a line under the rows says it stands in «Not attributed». Each row carries
 * `data-source`, its source's class and subject or `rest` or `unattributed`, which is what a
 * reader selects it by. The block has no link of its own: the one above opens the same work.
 * It stands on the summary's grid, as the list of who worked does: a source's share in the
 * column of a role's tokens and its cost in that of a role's cost. A source's name, a tool's
 * `server/tool` among them, may break after each `/` (`vSlashBreaks`) rather than inside a word.
 *
 * A cost nobody reported says so and is never a zero. A read that failed says that it failed,
 * because not knowing is not the same as there being nothing, and offers to read again.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import InspectorCardUsage from '@/widgets/work-item-inspector/components/InspectorCardUsage.vue'
import McpUsageNote from '@/widgets/work-item-inspector/components/McpUsageNote.vue'
import UsageAccounts from '@/widgets/work-item-inspector/components/UsageAccounts.vue'
import UsageFacts from '@/widgets/work-item-inspector/components/UsageFacts.vue'
import UsageQuota from '@/widgets/work-item-inspector/components/UsageQuota.vue'
import WorkUsageFailure from '@/widgets/work-item-inspector/components/WorkUsageFailure.vue'
import { itemAnalyticsLink } from '@/widgets/work-item-inspector/utils/analyticsLink.ts'
import { contextRows, rereading } from '@/widgets/work-item-inspector/utils/contextRows.ts'
import type { ContextRow } from '@/widgets/work-item-inspector/utils/contextRows.ts'
import { injectInspectorUsage } from '@/widgets/work-item-inspector/utils/useInspectorRecord.ts'
import {
  isEstimated,
  saysAnything,
  useUsageWords,
} from '@/widgets/work-item-inspector/utils/useUsageWords.ts'
import { whoWorked } from '@/widgets/work-item-inspector/utils/whoWorked.ts'
import type { WhoWorked } from '@/widgets/work-item-inspector/utils/whoWorked.ts'

import ScreenLink from '@/shared/ui/ScreenLink.vue'
import { vSlashBreaks } from '@/shared/ui/slashBreaks.ts'
import VDisclosure from '@/shared/ui/VDisclosure.vue'
import WhyWords from '@/shared/ui/WhyWords.vue'

const expanded = defineModel<boolean>('expanded', { default: false })
const { n, t, te } = useI18n()
const {
  cost,
  durations,
  explanations,
  figures: rowFigures,
  itemCost,
  tokenFigure,
} = useUsageWords()
const inspector = injectInspectorUsage()
const read = inspector?.read
const runs = inspector?.runs

const usage = computed(() => {
  const answer = read?.usage.value ?? null
  return answer && saysAnything({ ...answer, seconds: answer.agent_seconds }) ? answer : null
})
const itemShares = computed(() => {
  const data = usage.value
  if (data?.scope !== 'tree') return []
  return data.by_item
    .filter((line) => line.work_item_id)
    .map((line) => ({
      key: line.work_item_id ?? '',
      name:
        [line.reference, line.title].filter(Boolean).join(' · ') || t('workItem.usage.removedItem'),
      facts: rowFigures({ ...line, seconds: line.agent_seconds }, isEstimated(data)),
    }))
})
const recorded = computed(() => read?.usage.value)
const sessionsLabel = computed(() =>
  t(usage.value?.scope === 'tree' ? 'workItem.usage.sessionsTree' : 'workItem.usage.sessions'),
)
const sessionsHint = computed(() =>
  t(
    usage.value?.scope === 'tree'
      ? 'workItem.usage.sessionsTreeNote'
      : 'workItem.usage.sessionsNote',
  ),
)
const failed = computed(() => Boolean(read?.failed.value))
/** A goal's rows read their own runs; when those fail, the rows say so and Retry reads only the failed requests. */
const runsFailed = computed(() => Boolean(runs?.failed.value))
const retry = () => {
  if (failed.value) read?.read()
  if (runsFailed.value) runs?.read()
}

/** The way to the same work on the Analytics page, and words that say how much of it opens. */
const analytics = computed(() => {
  if (!usage.value) return null
  const link = itemAnalyticsLink(usage.value)
  return {
    href: link.href,
    words: link.ownOnly ? t('workItem.usage.inAnalyticsOwn') : t('workItem.usage.inAnalytics'),
  }
})

const noData = computed(() => t('workItem.usage.noData'))
const modelNote = computed(() => (usage.value ? explanations(usage.value, false).unpriced : ''))
const explained = computed(() => (usage.value ? explanations(usage.value) : null))

/** Each figure with its word and what it counts, its why; a figure with no data has none. */
const figures = computed(() => {
  const shown = usage.value
  const why = explained.value
  if (!shown || !why) return []
  const { elapsed, agents } = durations(shown)
  return [
    {
      key: 'work',
      label: t('workItem.usage.work'),
      value: elapsed,
      why: [t('workItem.usage.lineMeaning'), ...why.work],
    },
    ...(agents
      ? [
          {
            key: 'agents',
            label: t('workItem.usage.allAgents'),
            value: agents,
            why: why.agents,
          },
        ]
      : []),
    {
      key: 'cost',
      label: t('workItem.usage.cost'),
      value: itemCost(shown),
      why: why.cost,
    },
    {
      key: 'tokens',
      label: t('workItem.usage.newTokens'),
      value: tokenFigure(shown.tokens),
      why: [t('workItem.usage.processedNote')],
    },
  ].map((figure) => {
    const value = figure.value || noData.value
    return {
      key: figure.key,
      label: figure.label,
      value,
      words: `${figure.label} ${value}`,
      why: figure.value ? figure.why.join(' ') || undefined : undefined,
    }
  })
})

/** Who did the work: the role, then the class its run was launched with, or an adviser's run's. */
function roleName(line: WhoWorked, repeated: boolean) {
  const name = t(`workItem.usage.role.${line.role}`)
  if (!repeated && !line.launch_class.unknown && line.launch_class.id === null) return name
  let launch = t('workItem.usage.classNone')
  if (line.launch_class.unknown) launch = t('workItem.usage.classUnknown')
  else if (line.launch_class.id !== null) launch = line.launch_class.id
  return [name, launch].join(' · ')
}

const who = computed(() => {
  const lines = whoWorked(usage.value?.roles ?? [])
  const counts = new Map<string, number>()
  for (const line of lines) counts.set(line.role, (counts.get(line.role) ?? 0) + 1)
  return lines.map((line) => ({
    key: `${line.role}:${line.launch_class.unknown ? '?' : (line.launch_class.id ?? '')}`,
    name: roleName(line, (counts.get(line.role) ?? 0) > 1),
    facts: rowFigures(line),
  }))
})

const percent = (whole: number) => n(whole / 100, 'percent')

/** A source by its name as the client wrote it, or the words that name it. */
function sourceName(row: ContextRow): string {
  const words = 'workItem.usage.context'
  if (row.kind === 'rest') return t(`${words}.rest`)
  if (row.kind === 'unattributed' || row.klass === null) return t(`${words}.unattributed`)
  const kind = t(`${words}.classes.${row.klass}`)
  const subject = row.subject
  if (row.klass === 'output' || row.klass === 'advisor' || subject === null) return kind
  if (row.klass === 'tool') return subject
  if (row.klass === 'skill')
    return subject === '*' ? t(`${words}.listing`) : t(`${words}.skill`, { name: subject })
  const known = `${words}.subjects.${subject === 'tools:builtin' ? 'toolsBuiltin' : subject}`
  return t(`${words}.named`, { kind, name: te(known) ? t(known) : subject })
}

/** What the context of the same work went to, and whether part of it is still read again. */
const context = computed(() => {
  const shown = usage.value
  const read = shown?.context ?? null
  if (!shown || !read) return null
  const rows = contextRows(read, shown.estimated_api_cost_usd).map((row) => {
    const name = sourceName(row)
    let spent = noData.value
    if (row.cents !== null)
      spent = cost(row.cents === 0 && (row.usd ?? 0) > 0 ? row.usd : row.cents / 100)
    return {
      key: row.key,
      percent: row.percent,
      under: row.under,
      name: row.provisional ? t('workItem.usage.context.running', { name }) : name,
      facts: [
        {
          key: 'share',
          text: row.under
            ? t('workItem.usage.context.under', { percent: percent(1) })
            : percent(row.percent),
        },
        { key: 'cost', text: spent },
      ],
    }
  })
  if (!rows.length) return null
  return {
    caption: t(
      shown.scope === 'tree'
        ? 'workItem.usage.context.captionTree'
        : 'workItem.usage.context.caption',
    ),
    rows,
    rereading: rereading(read),
  }
})
const hasParts = computed(() => {
  const item = usage.value
  return Boolean(
    item &&
    (itemShares.value.length ||
      who.value.length ||
      item.account_stretches.length ||
      item.quota.weeks.length ||
      item.quota.unknown_share ||
      context.value),
  )
})
const breakdowns = computed(() =>
  [
    { key: 'items', label: t('workItem.usage.byItem'), rows: itemShares.value },
    { key: 'roles', label: t('workItem.usage.roles'), rows: who.value },
  ].filter((group) => group.rows.length),
)
const breakdownTitle = computed(() =>
  t(hasParts.value ? 'workItem.usage.breakdown' : 'workItem.usage.calculation'),
)
</script>

<template>
  <section
    v-if="usage || inspector?.isContainer.value"
    class="work-usage"
    :aria-label="t('workItem.usage.work')"
  >
    <div class="work-usage-head">
      <InspectorCardUsage
        :expanded="expanded"
        @details="expanded = !expanded"
      >
        <ScreenLink
          v-if="analytics"
          data-card-analytics="report"
          class="work-usage-analytics"
          :href="analytics.href"
          >{{ analytics.words }}</ScreenLink
        >
        <p
          v-if="usage"
          class="work-usage-figures"
        >
          <WhyWords
            class="work-usage-figure"
            :text="`${sessionsLabel} ${usage.sessions}`"
            :why="sessionsHint"
            >{{ sessionsLabel }}
            <span class="work-usage-value">{{ usage.sessions }}</span></WhyWords
          >
        </p>
      </InspectorCardUsage>
    </div>
    <p
      v-if="modelNote"
      class="work-usage-note"
    >
      {{ modelNote }}
    </p>
    <VDisclosure
      v-if="usage"
      v-model:open="expanded"
      subgrid
    >
      <template #summary>{{ breakdownTitle }}</template>
      <div
        v-for="group in breakdowns"
        :key="group.key"
        class="work-usage-part"
      >
        <span class="work-usage-caption">{{ group.label }}</span>
        <ul
          class="work-usage-grid usage-rows"
          :data-breakdown="group.key"
          :aria-label="group.label"
        >
          <li
            v-for="row in group.rows"
            :key="row.key"
            class="work-usage-row usage-row"
          >
            <span class="work-usage-name">{{ row.name }}</span>
            <UsageFacts
              class="work-usage-facts"
              :facts="row.facts"
              columns
            />
          </li>
        </ul>
      </div>
      <div
        v-if="usage.account_stretches.length"
        class="work-usage-part"
      >
        <span class="work-usage-caption">{{ t('workItem.usage.accounts') }}</span>
        <UsageAccounts
          class="work-usage-whole"
          :usage="usage"
          :estimated="isEstimated(usage)"
        />
      </div>
      <UsageQuota
        class="work-usage-whole"
        :quota="usage.quota"
      />
      <div
        v-if="context"
        class="work-usage-part"
      >
        <span class="work-usage-caption">{{ context.caption }}</span>
        <ul
          class="work-usage-grid work-usage-grid-two usage-rows"
          data-breakdown="context"
          :aria-label="context.caption"
        >
          <li
            v-for="row in context.rows"
            :key="row.key"
            class="work-usage-row usage-row"
            :data-source="row.key"
          >
            <span
              v-slash-breaks="row.name"
              class="work-usage-name"
            />
            <UsageFacts
              class="work-usage-facts"
              :facts="row.facts"
              columns
            />
            <span
              aria-hidden="true"
              class="context-track"
            >
              <span
                class="context-share"
                :class="{ 'context-trace': row.under }"
                :style="{ inlineSize: `${row.percent}%` }"
              />
            </span>
          </li>
        </ul>
        <p
          v-if="context.rereading"
          class="work-usage-note"
          data-part="rereading"
        >
          {{ t('workItem.usage.context.partial') }}
        </p>
      </div>
      <div class="work-usage-part">
        <span
          v-if="hasParts"
          class="work-usage-caption"
          >{{ t('workItem.usage.calculation') }}</span
        >
        <p class="work-usage-totals">
          <WhyWords
            v-for="figure in figures"
            :key="figure.key"
            class="work-usage-figure"
            :text="figure.words"
            :why="figure.why"
            >{{ figure.label }} <span class="work-usage-value">{{ figure.value }}</span></WhyWords
          >
        </p>
      </div>
    </VDisclosure>
  </section>
  <p
    v-if="!usage && !failed && !recorded?.mcp?.writes && recorded"
    class="work-usage-note"
  >
    {{ t('workItem.usage.noWork') }}
  </p>
  <McpUsageNote
    v-if="recorded?.mcp?.writes"
    :counts="recorded.mcp"
    :measured="Boolean(usage)"
    :scope="recorded.scope"
    :value="recorded.work_item_id"
  />
  <WorkUsageFailure
    v-if="failed || runsFailed"
    :stale="failed && !!usage"
    @retry="retry"
  />
</template>

<style scoped src="@/widgets/work-item-inspector/components/usageRows.css"></style>

<style scoped>
/* One grid for the whole summary: a name, then the three columns of figures its lists stand in
   through `subgrid`, so that a figure of one list stands in the column of the same figure of the
   other, however wide the widest of either is. Everything else spans the grid. */
.work-usage {
  display: grid;
  grid-template-columns: minmax(0, 1fr) repeat(3, auto);
  grid-column: 1 / -1;
  gap: var(--space-2) var(--size-column-gutter);
  min-width: 0;
}

.work-usage-head,
.work-usage-totals,
.work-usage-note,
.work-usage-part,
.work-usage-caption,
.work-usage-whole {
  grid-column: 1 / -1;
}

.work-usage-head {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-2);
}

/* Figures with their words, a row that wraps between them and keeps each amount whole, as the chain's
   figures do. The figure is what the row is read for, so it takes the ink and the word does not. */
.work-usage-figures,
.work-usage-totals {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  font-variant-numeric: tabular-nums;
}

/* In the breakdown, keep time beside time, then cost beside tokens. */
.work-usage-totals {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
  row-gap: var(--space-2);
  justify-items: start;
}

.work-usage-figure {
  min-width: 0;
  overflow-wrap: anywhere;
}

.work-usage-value {
  color: var(--color-text);
  font-weight: 500;
  white-space: nowrap;
}

.work-usage-note {
  margin: 0;
  color: var(--color-text-tertiary);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.work-usage-part {
  display: grid;
  grid-template-columns: subgrid;
  row-gap: var(--space-2);
  min-width: 0;

  &:not(:first-child) {
    margin-block-start: var(--space-4);
  }
}

.work-usage-caption {
  color: var(--color-text);
  font: var(--font-group-heading);
}

/* A name and its figures: where the drawer has room the figures stand in the summary's columns
   at the end, where they compare down the list and from one list to the other, and otherwise on
   a line of their own under the name. */
.work-usage-grid {
  grid-template-columns: subgrid;
  grid-column: 1 / -1;
  padding: 0;
  margin: 0;
  color: var(--color-text);
  font: var(--font-detail);
  font-variant-numeric: tabular-nums;
  list-style: none;
}

.work-usage-name {
  grid-column: 1 / -1;
  color: var(--color-text-muted);
  overflow-wrap: anywhere;
}

.work-usage-facts {
  grid-column: 1 / -1;
  color: var(--color-text);
}

.context-track {
  grid-column: 1 / -1;
  height: var(--space-1);
  background: var(--color-surface-muted);
  overflow: clip;
  border-radius: var(--radius-status);
}

.context-share {
  display: block;
  height: 100%;
  background: var(--color-series-1);

  &.context-trace {
    min-inline-size: var(--space-hair);
  }

  @media (forced-colors: active) {
    background: CanvasText;
    forced-color-adjust: none;
  }
}

@container drawer (width >= 560px) {
  .work-usage-name {
    grid-column: 1;
  }

  /* A source has no time, so its name takes that column too: its share stands under the roles'
     tokens, which it is a share of, and its cost under their cost. */
  .work-usage-grid-two .work-usage-name {
    grid-column: 1 / -3;
  }
}
</style>
