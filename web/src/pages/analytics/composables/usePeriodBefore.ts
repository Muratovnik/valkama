/**
 * The period before an answer of the usage read, for the overview: step by step for the chart that
 * outlines it, and by project and by model for what changed.
 *
 * The read's own comparison holds the period before as one total and its rows by task alone, so
 * this asks the same read once more a dimension for the very period the answer's figures are
 * compared with (`compared`), with the filters the answer was read with: the figures, the outline
 * and what changed then say one period before, never two. An outline needs one figure a step,
 * which the read by project carries as any other does, so it asks nothing of its own.
 *
 * Asked again for each new answer, and the reads of the one before dropped. While they are read,
 * and when they fail or the answer holds no period before, there is no outline: the chart says
 * which, and never draws the last answer's outline behind a new answer's steps. They go through the
 * page's shared reads (`useSharedUsage`), as every read of the page does; an answer that replaces
 * another asks them there before it is shown (`useUsageRead`), and what is already in hand is drawn
 * with the answer it belongs to, so nothing of it leaves the page between the two.
 */
import { computed, onScopeDispose, shallowRef, watch } from 'vue'

import { useSharedUsage } from '@/pages/analytics/composables/useSharedUsage.ts'
import type { PeriodBounds } from '@/pages/analytics/utils/analyticsPeriod.ts'

import type {
  Usage,
  UsageDimension,
  UsageFilters,
  UsageQuery,
  UsageReadFilters,
  UsageStep,
} from '@/shared/api/analyticsApi.ts'

/** The steps of the period before, or that they are being read or could not be. */
export type BeforeSteps = Usage['series'] | 'failed' | 'loading'

/** The dimensions the overview reads the period before by; the first carries the outline's steps. */
export const BEFORE_BY = ['project', 'model'] as const
type BeforeDimension = (typeof BEFORE_BY)[number]
/** The period before by a dimension, or that it is being read or could not be. */
export type BeforeRead = Usage | 'failed' | 'loading'

const every = (read: BeforeRead): Record<BeforeDimension, BeforeRead> => ({
  project: read,
  model: read,
})

/** The read of the period before, step by step, with the filters the answer was read with. */
export const beforeStepsQuery = (
  compared: PeriodBounds,
  filters: UsageReadFilters,
  step: UsageStep,
  groupBy: readonly UsageDimension[] = [],
): UsageQuery => ({ ...compared, groupBy, filters, compare: false, step })

export function usePeriodBefore(options: {
  /** The period the answer's figures are compared with; null when it was not read. */
  compared: () => PeriodBounds | null
  /** The filters the answer was read with, its scope's project among them. */
  filters: () => UsageFilters
  usage: () => Usage
}) {
  const shared = useSharedUsage()
  const reads = shallowRef(every('loading'))
  let reading: AbortController | null = null
  const settle = (by: BeforeDimension, read: BeforeRead) => {
    reads.value = { ...reads.value, [by]: read }
  }

  async function readBy(by: BeforeDimension, query: UsageQuery, signal: AbortSignal) {
    try {
      const before = await shared.read(query, signal)
      if (!signal.aborted) settle(by, before)
    } catch {
      if (!signal.aborted) settle(by, 'failed')
    }
  }

  function read() {
    reading?.abort()
    const controller = new AbortController()
    reading = controller
    const usage = options.usage()
    const compared = options.compared()
    if (!compared) {
      reads.value = every('failed')
      return
    }
    const asked = BEFORE_BY.map((by) => {
      const query = beforeStepsQuery(compared, options.filters(), usage.period.step, [by])
      return { by, query, held: shared.peek(query) }
    })
    reads.value = {
      ...every('loading'),
      ...Object.fromEntries(asked.flatMap(({ by, held }) => (held ? [[by, held]] : []))),
    }
    for (const { by, query, held } of asked) if (!held) void readBy(by, query, controller.signal)
  }

  watch([options.usage, options.compared], read, { immediate: true })
  onScopeDispose(() => reading?.abort())

  const steps = computed<BeforeSteps>(() => {
    const [outline] = BEFORE_BY
    const before = reads.value[outline]
    return typeof before === 'string' ? before : before.series
  })
  return { reads, steps }
}
