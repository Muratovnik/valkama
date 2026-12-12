/**
 * The read behind a split section: the answer on show again, broken down by its own dimension and
 * the one it is split by, for exactly the period and the filters that answer was read with — the
 * period by its moments as the answer wrote them, so the two never disagree about where a day
 * starts, and by the answer's steps, so its days, hours or minutes stand as the answer's do. Where the answer on show is compared with a period before, that period is read by both
 * as well, by the moments the answer names for it, and stands in the crossed answer as its
 * comparison; its pairs are what the table sets beside each pair now.
 *
 * It is asked whenever the answer on show is replaced or the second dimension changes, and drops
 * the read it replaces, so a slow one never draws over a later one. While it asks, the last crossed
 * answer of the same request stays on screen, and a read that fails keeps it there too, and
 * the bar says the read failed with the page's (`usePanelPartFailed`), as a side panel over the
 * bar does in room of its own (`failedAgain`); one with no pairs to keep says so in the table,
 * which may ask again (`retry`). Dropped there, the pairs went from the
 * charts and the table at the first refresh that failed, which gave its place to one line of
 * words. With no answer on show, no second dimension, or one the section already breaks
 * down by, nothing is asked. It goes through the page's shared reads (`useSharedUsage`), so a split chosen again for
 * the same view takes the answer it had.
 */
import { computed, onScopeDispose, shallowRef, watch } from 'vue'

import { useColourPlaces } from '@/pages/analytics/composables/useColourPlaces.ts'
import { usePanelPartFailed } from '@/pages/analytics/composables/useReadStanding.ts'
import { useSharedUsage } from '@/pages/analytics/composables/useSharedUsage.ts'

import { pageDimensionOf } from '@/shared/api/analyticsApi.ts'
import type { Usage, UsageDimension, UsageFilters } from '@/shared/api/analyticsApi.ts'

export type CrossRead =
  /** A read that failed, beside the crossed answer it was to replace, if one stood. */
  | { status: 'failed'; usage: Usage | null }
  | { status: 'off' }
  | { status: 'reading'; usage: Usage | null }
  | { status: 'ready'; usage: Usage }

export function useCrossRead(options: {
  across: () => UsageDimension | null
  /** The filters the answer on show was read with, its scope's project among them. */
  filters: () => UsageFilters
  /** The answer on show; null while there is none. */
  usage: () => Usage | null
}) {
  const shared = useSharedUsage()
  const places = useColourPlaces()
  const state = shallowRef<CrossRead>({ status: 'off' })
  /** Whether a read again failed, the pairs it was to replace kept on show. */
  const failedAgain = computed(() => state.value.status === 'failed' && state.value.usage !== null)
  usePanelPartFailed(() => failedAgain.value)
  let reading: AbortController | null = null
  let shownFor: string | null = null

  async function read() {
    reading?.abort()
    reading = null
    const usage = options.usage()
    const across = options.across()
    const by = usage && pageDimensionOf(usage)
    if (!usage || !across || !by || across === by) {
      shownFor = null
      state.value = { status: 'off' }
      return
    }
    const controller = new AbortController()
    reading = controller
    const shown = state.value
    const { utc_offset: utcOffset, step } = usage.period
    const filters = options.filters()
    const query = ({ from, to }: { from: string; to: string }) => ({
      from,
      to,
      utcOffset,
      step,
      groupBy: [by, across],
      filters,
      compare: false,
    })
    const { comparison } = usage
    const currentQuery = query(usage.period)
    const previousQuery = comparison ? query(comparison.period) : null
    const key = JSON.stringify([
      shared.key(currentQuery),
      previousQuery && shared.key(previousQuery),
    ])
    // A refresh replaces the base object even when both scoped periods are identical.
    const kept = 'usage' in shown && shownFor === key ? shown.usage : null
    state.value = { status: 'reading', usage: kept }
    try {
      const [now, before] = await Promise.all([
        shared.read(currentQuery, controller.signal),
        previousQuery ? shared.read(previousQuery, controller.signal) : null,
      ])
      const crossed: Usage = {
        ...now,
        comparison: before
          ? {
              period: comparison?.period ?? before.period,
              total: before.total,
              rows: before.rows,
              unplaced: before.unplaced,
            }
          : null,
      }
      if (controller.signal.aborted) return
      places.take([by, across], now, filters)
      shownFor = key
      state.value = { status: 'ready', usage: crossed }
    } catch {
      if (!controller.signal.aborted) state.value = { status: 'failed', usage: kept }
    }
  }

  watch([options.usage, options.across, options.filters], () => void read(), { immediate: true })
  onScopeDispose(() => reading?.abort())

  return { state, failedAgain, retry: read }
}
