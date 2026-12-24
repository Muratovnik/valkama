import { useI18n } from 'vue-i18n'

import { useUsageSpan } from '@/entities/work-item/composables/useUsageSpan.ts'

import type { ItemUsage, SessionUsage, UsageTokens } from '@/shared/api/planningUsageApi.ts'
import { tokensAnew } from '@/shared/lib/tokensAnew.ts'

/**
 * The words of a usage read, in the one way the card says them. A number the server has
 * no data for reads as no data and never as a zero; what is only an estimate says so with
 * «≈». Partial prices say what is missing separately from the estimate.
 */

/** What a line of the read says of time and spending, whichever line it is. */
type Price = Pick<ItemUsage, 'estimated_api_cost_usd' | 'unpriced_tokens'> &
  Partial<Pick<ItemUsage, 'unpriced_models'>>

export type UsageFigures = Price &
  Pick<ItemUsage, 'tokens'> & {
    /** What this line's time is, in seconds: the clock's or the sum of its agents'. */
    seconds: number
  }

export const ESTIMATE = '≈\u{A0}'
/** The least cost a figure counts, a cent: under it a cost reads «< $0.01». */
export const LEAST_COST = 0.01
/** From here a count is said in thousands, whose word takes the same form at any number. */
const COMPACT_FROM = 1000

/** Whether a line has anything to say: a read with nothing in it is no line and no zeros. */
export function saysAnything(line: UsageFigures): boolean {
  return (
    line.seconds > 0 ||
    line.estimated_api_cost_usd !== null ||
    tokensAnew(line.tokens) !== null ||
    line.tokens.cached_read !== null ||
    line.unpriced_tokens > 0
  )
}

/** Whether the read's time is, in whole or in part, rebuilt rather than observed. */
export const isEstimated = (usage: Pick<ItemUsage, 'quality'>) =>
  usage.quality === 'estimated' || usage.quality === 'mixed'

export function useUsageWords() {
  const { n, t } = useI18n()

  const compact = (value: number) => n(value, 'compact')
  const money = (value: number) => n(value, 'usd')
  const { span, preciseSpan } = useUsageSpan()

  /** A span of work, marked when it is an estimate; empty where no time was counted. */
  function time(seconds: number, estimated = false): string {
    if (seconds <= 0) return ''
    return `${estimated ? ESTIMATE : ''}${span(seconds)}`
  }

  /**
   * A cost, marked as the estimate it always is, and as incomplete when models are left out
   * of it; empty where no request had a price. Under a cent it says so rather than «$0.00».
   */
  function cost(usd: number | null, incomplete = false): string {
    if (usd === null) return ''
    const amount =
      usd > 0 && usd < LEAST_COST ? `<\u{A0}${money(LEAST_COST)}` : `${ESTIMATE}${money(usd)}`
    return incomplete ? t('workItem.usage.partialCost', { amount }) : amount
  }

  /** Percentage points, not a ratio. A share that rounds to an endpoint must not look
   * absent or complete. A weekly reading can go past 100. As for cost, a bound
   * replaces the approximation sign. */
  function usagePercent(points: number, kind: 'time' | 'quota' | 'factor'): string {
    const format = kind === 'time' && points >= 1 && points <= 99 ? 'percent' : 'percentTenths'
    const said = (ratio: number) => n(ratio, format)
    if (points > 0 && points < 0.1) return `<\u{A0}${said(0.001)}`
    if (points > 99.9 && points < 100) return `>\u{A0}${said(0.999)}`
    if (points > 100 && points < 100.1) return `>\u{A0}${said(1)}`
    return `${kind === 'quota' ? ESTIMATE : ''}${said(points / 100)}`
  }

  function tokenCount(count: number) {
    return t('workItem.usage.tokens', { count: compact(count) }, Math.min(count, COMPACT_FROM))
  }

  /** The tokens processed anew with their word; empty when no request reported any. */
  function tokens(spent: UsageTokens): string {
    const anew = tokensAnew(spent)
    return anew === null ? '' : tokenCount(anew)
  }

  /** The tokens processed anew alone, for a place that already names them. */
  const tokenFigure = (spent: UsageTokens) => {
    const anew = tokensAnew(spent)
    return anew === null ? '' : compact(anew)
  }

  /** The missing count includes every token kind reported by unpriced rows. Its
   * denominator is not the newly processed tokens, nor a fraction of the bill. */
  function pricingGap(line: Price) {
    return line.unpriced_tokens
      ? t('workItem.usage.unpricedTokens', { tokens: tokenCount(line.unpriced_tokens) })
      : ''
  }

  /** Keep measured zero separate from missing data and work with no separate duration. */
  function figures(line: UsageFigures, estimated = false) {
    const noData = t('workItem.usage.noData')
    return [
      { key: 'time', text: time(line.seconds, estimated) || t('workItem.usage.onTheSide') },
      {
        key: 'tokens',
        text: tokens(line.tokens) || noData,
        bare: tokenFigure(line.tokens) || undefined,
        missingLabel:
          tokensAnew(line.tokens) === null ? t('workItem.usage.tokensLabel') : undefined,
      },
      {
        key: 'cost',
        text: itemCost(line) || noData,
        missingLabel: line.estimated_api_cost_usd === null ? t('workItem.usage.cost') : undefined,
        why: pricingGap(line) || undefined,
      },
    ]
  }

  /** The sum of the same intervals as on the card, including in Analytics. */
  function agentTime(usage: Pick<ItemUsage, 'agent_seconds' | 'elapsed_seconds' | 'quality'>) {
    return time(usage.agent_seconds, isEstimated(usage))
  }

  /**
   * The agents' own sum only where it reads otherwise than the time that passed. Two under a
   * minute that differ by a second or more are both said in seconds: «<1 min» twice would hide it.
   */
  function durations(usage: ItemUsage) {
    const { elapsed_seconds: elapsed, agent_seconds: agents } = usage
    const estimated = isEstimated(usage)
    const both = elapsed > 0 && agents > 0
    const [passed, worked] = [elapsed, agents].map((time) => Math.max(1, Math.round(time)))
    if (both && Math.max(passed, worked) < 60 && passed !== worked) {
      const mark = estimated ? ESTIMATE : ''
      return { elapsed: mark + preciseSpan(passed), agents: mark + preciseSpan(worked) }
    }
    return {
      elapsed: time(elapsed, estimated),
      agents: both && span(agents) === span(elapsed) ? '' : agentTime(usage),
    }
  }

  /**
   * What the figures of a read are, one sentence each and only those that apply, by the figure
   * each explains, and apart from them what a missing price does to the cost, or nothing.
   */
  function explanations(usage: ItemUsage, includeTokenGap = true) {
    const models = usage.unpriced_models.join(', ')
    const { elapsed_seconds: elapsed, agent_seconds: total } = usage
    const agents = elapsed > 0 && total > elapsed ? [t('workItem.usage.parallel')] : []
    const work: string[] = []
    if (elapsed > 0 && span(elapsed) !== preciseSpan(elapsed))
      work.push(t('workItem.usage.fullElapsed', { time: preciseSpan(elapsed) }))
    if (total > 0 && total !== elapsed && span(total) !== preciseSpan(total))
      agents.push(t('workItem.usage.fullAgentTime', { time: preciseSpan(total) }))
    if (usage.quality === 'estimated') work.push(t('workItem.usage.estimated'))
    if (usage.quality === 'mixed')
      work.push(
        t('workItem.usage.mixed', {
          part: span(usage.estimated_seconds),
          whole: span(usage.agent_seconds),
        }),
      )
    const key = usage.estimated_api_cost_usd === null ? 'unknownCost' : 'unpriced'
    return {
      work,
      agents,
      cost: usage.estimated_api_cost_usd === null ? [] : [t('workItem.usage.costNote')],
      unpriced: [
        models ? t(`workItem.usage.${key}`, { models }) : '',
        includeTokenGap ? pricingGap(usage) : '',
      ]
        .filter(Boolean)
        .join(' '),
    }
  }

  /** What the numbers of a read are, one sentence each, and only those that apply. */
  function notes(usage: ItemUsage): string[] {
    const { work, agents, cost, unpriced } = explanations(usage)
    return [...agents, ...cost, ...work, ...(unpriced ? [unpriced] : [])]
  }

  /**
   * How long a session's agents waited for their own background work after a turn ended, added
   * up over its runs: beside its work and never in it. Empty where there was none.
   */
  const background = (session: Pick<SessionUsage, 'excluded'>) => time(session.excluded.background)

  /**
   * An item's cost as its card's line says it: the estimate, marked incomplete when models are
   * left out of it, «no price» where none had one, and nothing where nothing was priced or asked.
   */
  function itemCost(usage: Price) {
    const usd = usage.estimated_api_cost_usd
    const missing = usage.unpriced_tokens > 0 || Boolean(usage.unpriced_models?.length)
    if (usd === null) return missing ? t('workItem.usage.noPrice') : ''
    return cost(usd, missing)
  }

  return {
    agentTime,
    background,
    cost,
    durations,
    explanations,
    figures,
    itemCost,
    notes,
    pricingGap,
    span,
    time,
    tokenCount,
    tokenFigure,
    tokens,
    usagePercent,
  }
}
