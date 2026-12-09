/**
 * The work production-analytics-table-core.spec.ts serves as usage: tasks of large figures, some
 * of whose costs have no price at all, at two prices.
 */
import { task } from '../../fixtures/analytics.ts'
import type { TimedStretch } from '../../fixtures/analytics.ts'
import type { Served } from '../servedContracts.ts'
import { usageServed } from '../servedUsage.ts'

/**
 * Twelve tasks with work today, the day before and four weeks before, in figures as long as a
 * busy month gives: some 22 hours, 300 million tokens, most of them read from the cache, and
 * `cost` dollars a task today, eleven more for each task after the first. Every third task's tokens
 * have no price at all, now and before, so its cost says only how many tokens go without one,
 * «316,4 млн токенов без цены», and its change «Оба без цены»; the last two did nothing before
 * («Ранее ничего»).
 */
const tasksCosting = (cost: number): TimedStretch[] =>
  Array.from({ length: 12 }, (_, index) => {
    const group = {
      work_item: task(index + 41, `Carry the release notes through the reviewer ${index + 1}`),
    }
    const unpriced = index % 3 === 1
    const spend = (seconds: number, tokens: number, dollars: number) =>
      unpriced
        ? { seconds, tokens, cost: null, unpriced: tokens }
        : { seconds, tokens, cost: dollars, unpriced: 0 }
    const now: TimedStretch = {
      at: new Date(2026, 10, 11, 9, index),
      group,
      spend: spend(80_000 - index * 1200, 316_400_000 - index * 9_100_000, cost + index * 11),
    }
    if (index >= 10) return [now]
    return [
      now,
      {
        at: new Date(2026, 10, 10, 9, index),
        group,
        spend: spend(6100 + index * 300, 21_600_000, 2391.08 + index),
      },
      {
        at: new Date(2026, 9, 1, 9, index),
        group,
        spend: spend(41_000 + index * 600, 216_400, 1544.5 + index),
      },
    ]
  }).flat()

/** 640 dollars a task: 5 606 dollars today for the eight tasks with a price. */
export const NO_PRICE = tasksCosting(640.25)

/**
 * 18 000 dollars a task: 147 734 dollars today, whose figures are long enough that no step of the
 * side panel's table brings its core into the frame at 1024 and 1440 pixels.
 */
export const DEAR = tasksCosting(18_406.25)

export const served: Served[] = [
  ...usageServed('served/analyticsTableCore.ts NO_PRICE', NO_PRICE),
  ...usageServed('served/analyticsTableCore.ts DEAR', DEAR),
]
