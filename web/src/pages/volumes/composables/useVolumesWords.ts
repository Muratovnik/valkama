/**
 * The words of the Volumes page's figures, in the one way it says them.
 *
 * A figure the read has no data for is «—» with a hint saying why, never a zero: spending of tasks
 * begun before usage was first counted to a card (`partly_measured`, `measured_from`), an estimate of open tasks none of
 * which has one. Work that was counted and spent nothing says so in words. Spending is agent
 * time, the sum of the stretches, the tokens processed anew and their cost at API prices, marked as
 * the card marks it: an estimate, and partial where some tokens have no price or some of the work
 * was not counted. An estimate of what is left is rounded, to an
 * hour and to a figure of tokens, since it is a rough figure, and names how many done tasks it is
 * judged by.
 */
import { useI18n } from 'vue-i18n'

import { useUsageWords } from '@/widgets/work-item-inspector/utils/useUsageWords.ts'

import {
  PARTS,
  UNKNOWN,
  useGoalSpendWords,
} from '@/entities/work-item/composables/useGoalSpendWords.ts'
import type { Figure } from '@/entities/work-item/composables/useGoalSpendWords.ts'

import type { Volumes, VolumesGoal } from '@/shared/api/volumesReadApi.ts'
import { dayFrom } from '@/shared/lib/periodDays.ts'
import { spanWords, spanWordsOf } from '@/shared/lib/timeSpan.ts'
import { tokensAnew } from '@/shared/lib/tokensAnew.ts'
import { heldRange } from '@/shared/lib/unbroken.ts'

type ProjectGroup = Volumes['outside']['by_project'][number]['project']

const HOUR = 3600

export function useVolumesWords() {
  const { n, t, locale } = useI18n()
  const { compact, comparison, span, tokenAmount } = useGoalSpendWords()

  const { cost, itemCost, pricingGap } = useUsageWords()

  /** A spend with its cost after its time and tokens, where any work was counted at all. */
  function priced(figure: Figure, spent: VolumesGoal['spent']): Figure {
    if (!spent.agent_seconds && !tokensAnew(spent.tokens)) return figure
    const { estimated_api_cost_usd: usd, partly_measured, unpriced_tokens } = spent
    const said =
      usd === null ? itemCost(spent) : cost(usd, unpriced_tokens > 0 || partly_measured > 0)
    return {
      text: [figure.text, said].filter(Boolean).join(PARTS),
      hint: [figure.hint, pricingGap(spent)].filter(Boolean).join(' '),
    }
  }

  /**
   * What a goal's work spent, its cancelled tasks left out, with the total they make in its hint
   * where the two read differently. Volumes alone knows when the store first counted work.
   */
  function spendOf(goal: VolumesGoal, measuredFrom: string | null): Figure {
    const measured = measuredFrom !== null
    const { base, all } = comparison(goal, measured)
    if (!measured) return base
    const own = priced(base, goal.spent)
    const whole = priced(all, goal.spent_with_cancelled).text
    if (own.text === whole) return own
    const total = t('volumes.goals.withCancelled', { amount: whole })
    return { text: own.text, hint: [total, own.hint].filter(Boolean).join(' ') }
  }

  /**
   * The inclusive dates pictured by the read, in the caller's calendar, their year only where it
   * is not this one, as a moment's (`useMoment`). Its own formatter rather than a named format: a
   * range is written by `formatRange`, which `d()` cannot write.
   */
  function dateRange(period: Volumes['period']): string {
    // Both dates are already in the reader's calendar. Their offsets can differ.
    const from = dayFrom(period.from.slice(0, 10))
    const last = new Date(dayFrom(period.to.slice(0, 10)).getTime() - 1)
    const now = new Date().getFullYear()
    const thisYear = from.getFullYear() === now && last.getFullYear() === now
    const range = new Intl.DateTimeFormat(locale.value, {
      day: 'numeric',
      month: 'short',
      year: thisYear ? undefined : 'numeric',
    }).formatRange(from, last)
    return heldRange(range)
  }

  /** How long ago a moment was, in its largest unit: «74 d», «5 h», «12 min». */
  function age(since: string, now: Date): string {
    const gone = Math.max(0, now.getTime() - Date.parse(since))
    return spanWords(gone, spanWordsOf(t), 1)
  }

  /** «Closed N of M». */
  const closed = (row: VolumesGoal) =>
    t('volumes.goals.closedOf', { closed: n(row.tasks.closed), total: n(row.tasks.total) })

  /** How many tasks stood under it at acceptance, or as work began, where the count moved since. */
  function accepted(row: VolumesGoal): string {
    const { baseline } = row
    if (!baseline || baseline.tasks === row.tasks.total) return ''
    const from = baseline.basis === 'started' ? 'volumes.goals.started' : 'volumes.goals.accepted'
    return t(from, { count: n(baseline.tasks) })
  }

  /**
   * What its open tasks have left, rounded to the hour and a figure of tokens, and the done tasks
   * it is judged by; «—» with no open task, or with none of them estimated.
   */
  function remaining(row: VolumesGoal): Figure & { basis: string } {
    const left = row.remaining
    if (left === null) return { text: UNKNOWN, hint: t('volumes.goals.nothingLeft'), basis: '' }
    if (left.estimated === 0) {
      const open = left.unestimated
      return {
        text: UNKNOWN,
        hint: t('volumes.goals.unestimated', { count: n(open) }, open),
        basis: '',
      }
    }
    const hours = Math.max(1, Math.round(left.agent_seconds / HOUR))
    const anew = tokensAnew(left.tokens)
    const text = [span(hours * HOUR), anew ? tokenAmount(anew) : ''].filter(Boolean).join(PARTS)
    const basis = t('volumes.goals.basis', { count: n(left.basis) }, left.basis)
    const hint =
      left.unestimated > 0
        ? t('volumes.goals.incomplete', { count: n(left.unestimated) }, left.unestimated)
        : ''
    return { text: `≈\u{A0}${text}`, hint, basis }
  }

  /**
   * A row's project: its name, or its id where the registry names none; tasks naming several or
   * none in their own words, after the space they stand in where the row names one.
   */
  function projectName(project: ProjectGroup, space: string | null): string {
    const several = project.combinations ? 'volumes.projects.several' : 'volumes.projects.none'
    const name = project.id === null ? t(several) : (project.name ?? project.id)
    return space === null ? name : `${space} · ${name}`
  }

  return { accepted, age, closed, compact, dateRange, projectName, remaining, span, spendOf }
}
