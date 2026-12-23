import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { TriageCount } from '@/pages/planning/composables/usePlanningCensus.ts'

import type { ClosedPeriod } from '@/entities/work-item/utils/closedPeriod.ts'

/** What the Work bar's line counts, read fresh on every change. */
type LineInput = () => {
  /** The space's own work; `elsewhere`, the cards of other spaces that name its project. */
  counts: {
    elsewhere: number
    matchedClosed: number
    matchedOpen: number
    open: number
    total: number
    triage?: TriageCount | null
  }
  /** The filter differs from the empty one. */
  filtered: boolean
}

/**
 * The facts of the line under the Work bar's row, each its own words: how much of the open work
 * the filter lets through, the other spaces' cards and the closed matches.
 */
export function useWorkBarLine(input: LineInput, range: () => ClosedPeriod | undefined) {
  const { t } = useI18n()

  /** «319 открытых из 1267», or what the filter let through of the open work. */
  const counts = computed(() => {
    const {
      counts: { matchedOpen, matchedClosed, open, total, triage },
      filtered,
    } = input()
    const period = range()
    if (period) {
      // Creation includes items that have since been closed.
      const count = matchedOpen + matchedClosed
      return period.event === 'created'
        ? t('workItem.filter.createdCount', { count })
        : t('workItem.filter.closedCount', { count })
    }
    // The cards in triage and the new ones among them are two numbers, told apart by name.
    if (triage) {
      const allNew = triage.fresh === triage.matched && triage.matched < triage.total
      return t(`workItem.filter.${allNew ? 'triagedNew' : 'triaged'}`, triage, triage.fresh)
    }
    return filtered
      ? t('workItem.filter.matched', { matched: matchedOpen, open }, open)
      : t('workItem.filter.open', { open, total }, open)
  })
  /**
   * Named apart as not this space's work, «и 3 из других пространств»: a fact of its own, so the
   * line breaks before it where both do not fit. Held to the count in one fact, the line ran
   * 15px past a phone's screen and its end was cut.
   */
  const elsewhere = computed(() => {
    const count = input().counts.elsewhere
    return count ? t('workItem.filter.elsewhere', { count }) : ''
  })
  /** Closed matches remain visible beside open matches, so both counts are named. */
  const closed = computed(() => {
    const {
      counts: { matchedClosed },
      filtered,
    } = input()
    return filtered && !range() && matchedClosed
      ? t('workItem.filter.closedToo', { closed: matchedClosed }, matchedClosed)
      : ''
  })
  return { closed, counts, elsewhere }
}
