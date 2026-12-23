/**
 * The records production-analytics-live-hint.spec.ts serves.
 */
import { task } from '../../fixtures/analytics.ts'
import type { TimedStretch } from '../../fixtures/analytics.ts'
import { at } from '../liveClock.ts'
import type { Served } from '../servedContracts.ts'
import { usageServed } from '../servedUsage.ts'

/** The first `count` tasks at work in one minute, each with a name that takes a line or two. */
const working = (count: number): TimedStretch[] =>
  Array.from({ length: count }, (_, index) => ({
    at: at(14, 11, 5),
    group: {
      work_item: task(index + 1, `Rework the import of long documents, part ${index + 1}`),
    },
    spend: { seconds: 600, cost: 20, tokens: 1_000_000 },
  }))

/** One task: a short legend, a short table under the chart and a hint of one row. */
export const ONE_TASK = working(1)
/** Five of them: the page over and under the chart is longer, and so is the hint. */
export const FIVE_TASKS = working(5)

export const served: Served[] = [
  ...usageServed('served/analyticsLiveHint.ts ONE_TASK', ONE_TASK),
  ...usageServed('served/analyticsLiveHint.ts FIVE_TASKS', FIVE_TASKS),
]
