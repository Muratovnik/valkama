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
import { computed, nextTick, onScopeDispose, shallowRef, watch } from 'vue'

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
export type ContextRead =
  | { status: 'failed' }
  | { status: 'loading' }
  | { status: 'no-period' }
  | {
      failedAgain: boolean
      /** The moment the answer came. */
      readAt: string
      refreshing: boolean
      status: 'ready'
      usage: ContextUsage
    }

export function useContextRead(options: {
  now: () => Date
  scope: () => UsageScope
  view: () => AnalyticsView
}) {
  const read = shallowRef<ContextRead>({ status: 'loading' })
  /**
   * Whether a read of another view is under way while the answer on show stays drawn: the
   * section dims it then (`useAnewDimmed`), as the other sections dim a new view. A refresh of
   * the same view dims nothing.
   */
  const anew = shallowRef(false)
  let reading: AbortController | null = null
  /** What names the answer on show, so a failed read keeps it only for the same view. */
  let shownFor: string | null = null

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

  async function refresh() {
    reading?.abort()
    const view = options.view()
    const bounds = periodBounds(view, options.now())
    if (!bounds) {
      read.value = { status: 'no-period' }
      shownFor = null
      anew.value = false
      return null
    }
    const controller = new AbortController()
    reading = controller
    const key = asked.value
    const held = read.value
    anew.value = held.status === 'ready' && shownFor !== key
    read.value = held.status === 'ready' ? { ...held, refreshing: true } : { status: 'loading' }
    try {
      // The server computes one report at a time. Let the reports for this view start
      // first when only the context tile needs us. Switching sections reuses this read.
      if (view.by !== CONTEXT_SECTION) {
        await nextTick()
        if (controller.signal.aborted || key !== asked.value) return null
      }
      const usage = await fetchContextUsage(
        {
          ...bounds,
          filters: filters.value,
          space: options.scope().space,
          step: stepOf(view),
        },
        controller.signal,
      )
      if (controller.signal.aborted) return null
      anew.value = false
      read.value = {
        status: 'ready',
        usage,
        readAt: new Date().toISOString(),
        refreshing: false,
        failedAgain: false,
      }
      shownFor = key
      return true
    } catch {
      if (controller.signal.aborted) return null
      anew.value = false
      // A refresh that fails keeps what it would have replaced; a read of another view does not,
      // or its figures would stand under the new period's or filter's name.
      if (held.status === 'ready' && shownFor === key)
        read.value = { ...held, refreshing: false, failedAgain: true }
      else {
        read.value = { status: 'failed' }
        shownFor = null
      }
      return false
    }
  }

  watch(asked, () => void refresh(), { immediate: true })
  onScopeDispose(() => reading?.abort())

  return { anew, read, refresh }
}
