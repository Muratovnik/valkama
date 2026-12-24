/**
 * The words of what a goal or a stage spent, in the one way every place says them: the Volumes
 * page's tree of goals, a goal's row in the Work list and a goal's card, so the same goal reads
 * the same there.
 *
 * Spending is agent time, the sum of the stretches, and the tokens processed anew. A figure the
 * read has no data for is «—» with a hint saying why, never a zero: nothing counted while the
 * goal's tasks began before usage was counted to a card (`partly_measured`), or no usage counted
 * to any card yet. Counted with some of its tasks begun before, the figure is marked as not
 * whole. Work that was counted and spent nothing says so in words.
 */
import { useI18n } from 'vue-i18n'

import { useUsageSpan } from '@/entities/work-item/composables/useUsageSpan.ts'

import type { UsageTokens } from '@/shared/api/planningUsageApi.ts'
import { tokensAnew } from '@/shared/lib/tokensAnew.ts'

/** What stands for a figure the read cannot give. */
export const UNKNOWN = '—'

/** What stands between a spend's time and its tokens, where a host may break the two apart. */
export const PARTS = ' · '

/** A figure and, where it is «—» or not whole, the hint that says why. */
export interface Figure {
  hint: string
  text: string
}

/** One of a goal's two spend numbers, as the reads give it. */
export interface GoalSpent {
  agent_seconds: number
  partly_measured: number
  tokens: UsageTokens
}

interface GoalTotals {
  spent: GoalSpent
  spent_with_cancelled: GoalSpent
}

export function useGoalSpendWords() {
  const { n, t } = useI18n()

  const compact = (value: number) => n(value, 'compact')
  const { span, preciseSpan } = useUsageSpan()

  /** A quantity beside a duration needs its own unit, even below a shared heading. */
  function tokenAmount(anew: number, exact = false): string {
    const value = exact ? n(anew) : compact(anew)
    const tokenForms = anew >= 1000 && !exact ? 5 : anew
    return t('volumes.goals.tokensUnit', { value }, tokenForms)
  }

  /** Time and tokens of a spend, joined; empty where nothing was counted. */
  function amount({ agent_seconds: seconds, tokens }: GoalSpent, exact = false): string {
    const anew = tokensAnew(tokens) ?? 0
    const formatTime = exact ? preciseSpan : span
    const time = seconds > 0 ? formatTime(seconds) : ''
    return anew ? [time, tokenAmount(anew, exact)].filter(Boolean).join(PARTS) : time
  }

  /**
   * What a goal spent. `measured` is false where no usage was ever counted to a card, which the
   * Volumes read says; a read that does not say it counts on the goal's own `partly_measured`.
   */
  function spent(line: GoalSpent, measured: boolean): Figure {
    if (!measured) return { text: UNKNOWN, hint: t('volumes.goals.neverMeasured') }
    const said = amount(line)
    const partly = line.partly_measured
    if (!said && partly > 0) return { text: UNKNOWN, hint: t('volumes.goals.spentUnknown') }
    if (!said) return { text: t('volumes.goals.noSpend'), hint: '' }
    if (partly > 0)
      return { text: `${said}+`, hint: t('volumes.goals.partly', { count: partly }, partly) }
    return { text: said, hint: '' }
  }

  /**
   * The two spends side by side, each in the one form every amount has. Where they read the same
   * and are not, the difference is too small for that form, and the second says itself exactly in
   * its hint instead of both changing how they are written.
   */
  function comparison(
    { spent: base, spent_with_cancelled: all }: GoalTotals,
    measured = true,
  ): { all: Figure; base: Figure; changed: boolean } {
    const own = spent(base, measured)
    const whole = spent(all, measured)
    const changed = own.text !== whole.text
    const hidden = !changed && measured && amount(base, true) !== amount(all, true)
    return {
      base: own,
      all: hidden
        ? {
            text: whole.text,
            hint: [whole.hint, t('volumes.goals.exactly', { amount: amount(all, true) })]
              .filter(Boolean)
              .join(' '),
          }
        : whole,
      changed,
    }
  }

  /** A second figure adds information only if cancelled work changed what the first one says. */
  function summary(goal: GoalTotals) {
    const { base, all, changed } = comparison(goal)
    const figures = [{ key: 'spent', label: t('volumes.goals.spent'), figure: base }]
    if (changed) {
      figures.push({
        key: 'spent-all',
        label: t('volumes.goals.spentAll'),
        figure: all,
      })
    }
    return figures
  }

  return { compact, span, tokenAmount, comparison, summary }
}
