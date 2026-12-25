<script setup lang="ts">
/**
 * What agents said the task would take beside what it took: the plan, the agent time since the
 * first estimate and what the newest one leaves. An open task says next to them how long tasks like
 * it took to close, which is history and never worked out of the estimate; a closed one, how long
 * it took itself. Under them stands every estimate, of the task and of its steps, with who named it.
 *
 * With no estimate it draws nothing. A figure is marked `data-plan-fact` by its key, a line of the
 * list `data-estimate`: `plan`, `again` or `step`.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { injectInspectorUsage } from '@/widgets/work-item-inspector/utils/useInspectorRecord.ts'
import { useItemPlanFact } from '@/widgets/work-item-inspector/utils/useItemPlanFact.ts'
import { ESTIMATE } from '@/widgets/work-item-inspector/utils/useUsageWords.ts'

import { useUsageSpan } from '@/entities/work-item/composables/useUsageSpan.ts'

import { CLOSED_SHARE } from '@/shared/api/planFactApi.ts'
import type { ItemPlanFact } from '@/shared/api/planFactApi.ts'
import type { WorkItemAgent } from '@/shared/api/planningModel.ts'
import { inlineWords, parseRichInline } from '@/shared/lib/richText.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'
import RichText from '@/shared/ui/RichText.vue'
import SessionLink from '@/shared/ui/SessionLink.vue'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = defineProps<{ agents: readonly WorkItemAgent[] }>()

const { n, t } = useI18n()
const moment = useMoment()
const { span } = useUsageSpan()
const { fact, failed, least, read, usual } = useItemPlanFact(injectInspectorUsage())

/** A measured time; none at all reads as zero minutes, not as under a minute. */
const time = (seconds: number) => (seconds > 0 ? span(seconds) : t('time.minutes', { count: 0 }))
const planned = (minutes: number) => span(minutes * 60)

function leftFigure(shown: ItemPlanFact, left: number) {
  const label = t('workItem.planFact.left')
  const newest = shown.estimates.at(-1)
  if (left === 0) {
    const over = newest ? newest.spent_seconds - newest.minutes * 60 : 0
    return {
      key: 'left',
      label,
      value: t('workItem.planFact.used'),
      detail: over >= 60 ? t('workItem.planFact.over', { time: span(over) }) : '',
    }
  }
  const total = shown.forecast_seconds
  return {
    key: 'left',
    label,
    value: ESTIMATE + span(left),
    // Without a second estimate the whole is the plan, which stands beside it.
    detail:
      shown.estimates.length > 1 && total !== null
        ? t('workItem.planFact.total', { time: span(total) })
        : '',
  }
}

function calendarFigure(shown: ItemPlanFact, seconds: number) {
  if (shown.closed_at !== null)
    return {
      key: 'closed',
      label: t('workItem.planFact.closed'),
      value: time(seconds),
      detail: '',
    }
  if (usual.value)
    return {
      key: 'usual',
      label: t('workItem.planFact.term'),
      value: t('workItem.planFact.termValue', { time: span(usual.value.seconds) }),
      detail: t('workItem.planFact.termWhy', {
        share: n(CLOSED_SHARE, 'percent'),
        count: n(usual.value.count),
        time: time(seconds),
      }),
    }
  return {
    key: 'taken',
    label: t('workItem.planFact.taken'),
    value: time(seconds),
    detail: least.value === null ? '' : t('workItem.planFact.termLater', { least: n(least.value) }),
  }
}

const figures = computed(() => {
  const shown = fact.value
  if (!shown || shown.spent_seconds === null) return []
  const { plan_minutes: plan, left_seconds: left, calendar_seconds: calendar } = shown
  return [
    {
      key: 'plan',
      label: t('workItem.planFact.plan'),
      value: plan === null ? t('workItem.planFact.noPlan') : planned(plan),
      detail: plan === null ? t('workItem.planFact.noPlanWhy') : '',
    },
    {
      key: 'spent',
      label: t('workItem.planFact.spent'),
      value: time(shown.spent_seconds),
      detail: '',
    },
    ...(left === null ? [] : [leftFigure(shown, left)]),
    ...(calendar === null ? [] : [calendarFigure(shown, calendar)]),
  ]
})

/** Who named an estimate, by the name the card gives the same agent. */
function who(named: { agent_id: string | null; session_id: string | null }) {
  const agent = props.agents.find(
    (one) => one.session_id === named.session_id && (one.agent_id || null) === named.agent_id,
  )
  const label = named.agent_id && agent ? agent.label || agent.agent_type : ''
  return {
    session: named.session_id,
    agent: named.agent_id,
    client: agent?.executor?.family,
    name: label ? inlineWords(parseRichInline(label)) : undefined,
  }
}

function stepTook(step: ItemPlanFact['steps'][number]) {
  if (step.spent_seconds === null) return ''
  const words = step.together ? 'workItem.planFact.together' : 'workItem.planFact.took'
  return t(words, { time: time(step.spent_seconds) })
}

const estimates = computed(() => {
  const shown = fact.value
  if (!shown) return []
  return [
    ...shown.estimates.map((one, at) => ({
      id: `task-${at}`,
      kind: one.plan ? 'plan' : 'again',
      label: t(`workItem.planFact.${one.plan ? 'plan' : 'again'}`),
      step: '',
      minutes: planned(one.minutes),
      who: who(one),
      model: one.model,
      at: one.named_at,
      took: t('workItem.planFact.after', { time: time(one.spent_seconds) }),
    })),
    ...shown.steps.map((one, at) => ({
      id: `step-${at}`,
      kind: 'step',
      label: t(`workItem.planFact.${one.text === null ? 'noCondition' : 'condition'}`),
      step: one.text ?? '',
      minutes: planned(one.minutes),
      who: who(one),
      model: null,
      at: one.named_at,
      took: stepTook(one),
    })),
  ]
})
</script>

<template>
  <section
    v-if="estimates.length"
    class="plan-fact"
    :aria-label="t('workItem.planFact.label')"
  >
    <h3 class="plan-fact-heading">{{ t('workItem.planFact.label') }}</h3>
    <dl
      v-if="figures.length"
      class="metric-group plan-fact-figures"
    >
      <div
        v-for="figure in figures"
        :key="figure.key"
        class="metric"
        :data-plan-fact="figure.key"
      >
        <dt class="metric-label">{{ figure.label }}</dt>
        <dd class="metric-value">
          {{ figure.value }}
          <span
            v-if="figure.detail"
            class="metric-detail"
            >{{ figure.detail }}</span
          >
        </dd>
      </div>
    </dl>
    <VDisclosure reach>
      <template #summary>
        {{ t('workItem.planFact.list', { count: n(estimates.length) }) }}
      </template>
      <ul class="estimate-list">
        <li
          v-for="one in estimates"
          :key="one.id"
          class="estimate"
          :data-estimate="one.kind"
        >
          <p class="estimate-named">
            {{ one.label }}
            <template v-if="one.step"
              ><RichText
                :source="one.step"
                inline
              />&nbsp;</template
            ><strong class="estimate-minutes">{{ one.minutes }}</strong>
          </p>
          <p class="estimate-who inline-facts">
            <span class="estimate-fact"
              ><SessionLink
                :session="one.who.session"
                :agent="one.who.agent"
                :client="one.who.client"
                :name="one.who.name"
            /></span>
            <span
              v-if="one.model"
              class="estimate-fact"
              >{{ one.model }}</span
            >
            <time
              class="estimate-fact"
              :datetime="one.at"
              >{{ moment(one.at) }}</time
            >
            <span
              v-if="one.took"
              class="estimate-fact"
              >{{ one.took }}</span
            >
          </p>
        </li>
      </ul>
    </VDisclosure>
  </section>
  <p
    v-if="failed"
    class="plan-fact-failed"
    role="status"
  >
    {{ t('workItem.planFact.failed') }}
    <VButton
      variant="ghost"
      size="inline"
      @click="read"
      >{{ t('platform.actions.retry') }}</VButton
    >
  </p>
</template>

<style scoped src="@/shared/ui/metricGroup.css"></style>
<style scoped src="@/widgets/work-item-inspector/components/inlineFacts.css"></style>
<style scoped>
/* The tab's grid cannot reach a part with two roots, so each takes the whole row itself. */
.plan-fact,
.plan-fact-failed {
  grid-column: 1 / -1;
}

.plan-fact {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  min-width: 0;
  container: plan-fact / inline-size;
}

.plan-fact-heading {
  margin: 0;
  color: var(--color-text);
  font: var(--font-name);
}

/* The columns of the usage figures over it, whose press takes this much off their end. */
.plan-fact-figures {
  grid-template-columns: repeat(2, minmax(0, 1fr));
  padding-inline-end: var(--space-fill-inset);
}

@container plan-fact (width >= 44rem) {
  .plan-fact-figures {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}

.estimate-list {
  display: grid;
  gap: var(--space-3);
  padding: 0;
  margin: 0;
  list-style: none;
}

.estimate {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.estimate-named,
.estimate-who {
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
}

.estimate-minutes {
  color: var(--color-text);
  font: var(--font-name);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.plan-fact-failed {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
