/**
 * The context composition of the page's period, as its section and its tile on the rail read it:
 * one read of the period grouped by source (`fetchContextUsage`), with the page's filters and
 * narrowed to its scope as the page's other reads are: the scope's project over the filter of
 * projects, and its space.
 *
 * The page owns it, since the tile shows its first class whatever section is on show: it is
 * asked when the page opens, when the period, the filters or the scope change, and on the bar's
 * refresh (`refresh`), which the live periods ask on their interval too. Neither the section on
 * show nor the measure asks it again. While it is read again the answer on show stays; a read
 * again of the same view that fails keeps it and says so (`failedAgain`), and a first read that
 * fails says the composition could not be read. A later read always replaces an earlier one, so
 * a slow answer never draws over a newer one.
 */
import { computed, nextTick } from 'vue'

import { useReportRead } from '@/pages/analytics/composables/useReportRead.ts'
import type { ReportRead } from '@/pages/analytics/composables/useReportRead.ts'
import { scopeFilters } from '@/pages/analytics/composables/useSharedUsage.ts'
import type { UsageScope } from '@/pages/analytics/composables/useSharedUsage.ts'
import { periodBounds, stepOf } from '@/pages/analytics/utils/analyticsPeriod.ts'

import { CONTEXT_SECTION } from '@/shared/api/analyticsAddress.ts'
import type { AnalyticsView } from '@/shared/api/analyticsAddress.ts'
import type { UsageFilters } from '@/shared/api/analyticsApi.ts'
import { fetchContextUsage } from '@/shared/api/analyticsContextApi.ts'
import type { ContextUsage } from '@/shared/api/analyticsContextApi.ts'

/**
 * Where the read stands: its first wait, an answer (`refreshing` while the next is read,
 * `failedAgain` once a read again failed and this one stayed), a first read that failed, or a
 * period the view names none of.
 */
export type ContextRead = ReportRead<{ usage: ContextUsage }>

export function useContextRead(options: {
  now: () => Date
  scope: () => UsageScope
  /** When a read of another part than the section on show may be sent (`useReadTurns`). */
  turn: () => Promise<void> | undefined
  view: () => AnalyticsView
}) {
  /** The filters the read carries: the page's, and the scope's project over its own. */
  const filters = computed<UsageFilters>(() => ({
    ...options.view().filters,
    ...scopeFilters(options.scope()),
  }))
  /** What names the read: the period, a preset or its own ends, the filters and the scope. */
  const asked = computed(() => {
    const { period, from, to } = options.view()
    return JSON.stringify({
      period,
      from,
      to,
      filters: filters.value,
      space: options.scope().space,
    })
  })

  return useReportRead<{ usage: ContextUsage }>({
    key: () => asked.value,
    bounds: () => periodBounds(options.view(), options.now()),
    async load(bounds, signal) {
      const view = options.view()
      // The server computes one report at a time. Let the reports for this view start
      // first when only the context tile needs us. Switching sections reuses this read.
      if (view.by !== CONTEXT_SECTION) {
        const key = asked.value
        await nextTick()
        const turned = options.turn()
        if (turned) await turned
        if (signal.aborted || key !== asked.value) return null
      }
      const usage = await fetchContextUsage(
        {
          ...bounds,
          filters: filters.value,
          space: options.scope().space,
          step: stepOf(view),
        },
        signal,
      )
      return { usage }
    },
  })
}
