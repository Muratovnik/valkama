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

import type { UsageTokens } from '@/shared/api/planningUsageApi.ts'
import { MINUTE, spanWords, spanWordsOf } from '@/shared/lib/timeSpan.ts'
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

export function useGoalSpendWords(withTokenUnit = false) {
  const { locale, t } = useI18n()

  const compact = (value: number) =>
    new Intl.NumberFormat(locale.value, { notation: 'compact', maximumFractionDigits: 1 }).format(
      value,
    )
  const span = (seconds: number) => spanWords(seconds * 1000, spanWordsOf(t))

  /** Restore just the units the two-unit duration hid. Usage is measured in milliseconds. */
  function preciseSpan(seconds: number): string {
    const millis = Math.round(seconds * 1000)
    const minutes = Math.floor(millis / MINUTE) % 60
    const rest = (millis % MINUTE) / 1000
    const parts = seconds >= 60 ? [span(seconds)] : []
    if (seconds >= 86_400 && minutes) parts.push(spanWordsOf(t).minutes(minutes))
    if (rest)
      parts.push(t('time.seconds', { count: new Intl.NumberFormat(locale.value).format(rest) }))
    return parts.join('\u{A0}')
  }

  /** Time and tokens of a spend, joined; empty where nothing was counted. */
  function amount(
    seconds: number,
    tokens: UsageTokens,
    exactTokens: boolean,
    exactTime: boolean,
  ): string {
    const anew = tokensAnew(tokens) ?? 0
    const formatTime = exactTime ? preciseSpan : span
    const time = seconds > 0 ? formatTime(seconds) : ''
    if (!anew) return time
    const value = exactTokens ? new Intl.NumberFormat(locale.value).format(anew) : compact(anew)
    const tokenForms = anew >= 1000 && !exactTokens ? 5 : anew
    const tokensWord = withTokenUnit ? t('volumes.goals.tokensUnit', { value }, tokenForms) : value
    return [time, tokensWord].filter(Boolean).join(PARTS)
  }

  /**
   * What a goal spent. `measured` is false where no usage was ever counted to a card, which the
   * Volumes read says; a read that does not say it counts on the goal's own `partly_measured`.
   */
  function spent(
    line: GoalSpent,
    measured: boolean,
    exactTokens: boolean,
    exactTime: boolean,
  ): Figure {
    if (!measured) return { text: UNKNOWN, hint: t('volumes.goals.neverMeasured') }
    const said = amount(line.agent_seconds, line.tokens, exactTokens, exactTime)
    const partly = line.partly_measured
    if (!said && partly > 0) return { text: UNKNOWN, hint: t('volumes.goals.spentUnknown') }
    if (!said) return { text: t('volumes.goals.noSpend'), hint: '' }
    if (partly > 0)
      return { text: `${said}+`, hint: t('volumes.goals.partly', { count: partly }, partly) }
    return { text: said, hint: '' }
  }

  /** Fixed columns and collapsible summaries compare the same unrounded measures. */
  function comparison({ spent: base, spent_with_cancelled: all }: GoalTotals, measured = true) {
    const baseTokens = tokensAnew(base.tokens)
    const allTokens = tokensAnew(all.tokens)
    const exactTokens =
      baseTokens !== null &&
      allTokens !== null &&
      baseTokens !== allTokens &&
      compact(baseTokens) === compact(allTokens)
    const timeChanged = base.agent_seconds !== all.agent_seconds
    const exactTime = timeChanged && span(base.agent_seconds) === span(all.agent_seconds)
    return {
      base: spent(base, measured, exactTokens, exactTime),
      all: spent(all, measured, exactTokens, exactTime),
      changed:
        timeChanged || base.partly_measured !== all.partly_measured || baseTokens !== allTokens,
    }
  }

  /** A second figure adds information only if cancelled work changed a measure or its coverage. */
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

  return { compact, span, comparison, summary }
}
