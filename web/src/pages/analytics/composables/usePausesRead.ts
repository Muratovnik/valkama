/**
 * The pauses before model requests over the page's period, as the pauses section reads them: one
 * read of `GET /api/analytics/pauses` at the browser's own offset, narrowed to the page's scope
 * (`UsageScope`) as its other reads are: the runs on the work its space's board holds, those of
 * its project in a project scope, and every run on the global page.
 *
 * The read goes back to the transcripts, which takes seconds over a long period, so it is asked
 * only while the section is on show — its panel owns it: when the panel opens, when the period,
 * the space or the project changes, and on the bar's refresh (`refresh`). Nothing else reaches
 * it: not the filters, the measure or the live interval. While it is read again the answer on show stays; a read again
 * that fails keeps it and says so, and a first read that fails says the pauses could not be read.
 * A later read always replaces an earlier one, so a slow answer never draws over a newer one.
 */
import { useReadAhead } from '@/pages/analytics/composables/useReadTurns.ts'
import { useReportRead } from '@/pages/analytics/composables/useReportRead.ts'
import type { UsageScope } from '@/pages/analytics/composables/useSharedUsage.ts'
import { periodBounds } from '@/pages/analytics/utils/analyticsPeriod.ts'

import type { AnalyticsView } from '@/shared/api/analyticsAddress.ts'
import { fetchPauses } from '@/shared/api/analyticsPausesApi.ts'
import type { Pauses, PausesReading } from '@/shared/api/analyticsPausesApi.ts'

/**
 * Where the read stands: not asked yet or its first wait (`progress`, how far the server got once
 * it says it is still reading), an answer (`readAt`, the moment it came,
 * `refreshing` while the next is read, `failedAgain` once a read again failed and this one stayed),
 * a first read that failed, or a period the view names none of.
 */
export function usePausesRead(options: { scope: () => UsageScope; view: () => AnalyticsView }) {
  const { anew, read, refresh } = useReportRead<{ pauses: Pauses }, PausesReading>({
    key: () => {
      const { period, from, to } = options.view()
      return JSON.stringify({ scope: options.scope(), period, from, to })
    },
    bounds: () => periodBounds(options.view(), new Date()),
    async load(bounds, signal, progress) {
      const { space, projectId } = options.scope()
      const query = { ...bounds, project: projectId, space }
      return { pauses: await fetchPauses(query, signal, progress) }
    },
  })

  // Until it is answered or the server says how far it got, which over a long period is all it says
  // for a while: the rest of the page does not wait for that.
  useReadAhead(() => read.value.status === 'loading' && !read.value.progress)

  return {
    anew,
    read,
    refresh: async () => {
      await refresh()
    },
  }
}
