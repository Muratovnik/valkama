/** Usage behind the value panels, their task cards and the full list's download. */
import { noTask, task, unknownTask, value } from '../fixtures/analytics.ts'
import type { TimedStretch } from '../fixtures/analytics.ts'
import { NIGHT_GROUP as NIGHT, WORK_GROUP as WORK } from '../fixtures/quotaSpent.ts'
import { workItem } from './planningFixtures.ts'

const on = (day: number) => new Date(2026, 10, day, 10)

/** The task the backend holds, whose card opens, under two models and two accounts. */
export const IMPORT = task(264, workItem.title)
export const IMPORT_NAME = `MAIN-264 ${workItem.title}`

/**
 * This week: the task above, thirteen more under model-b, so the section's list leaves some to
 * «All N», work with no task and work nobody can place; the task again the week before. Sixteen
 * values in all: fourteen tasks, no task and unknown work.
 */
export const WORLD: TimedStretch[] = [
  {
    at: on(10),
    group: { work_item: IMPORT, model: value('model-a'), ...WORK },
    spend: { seconds: 7200, tokens: 2_000_000, cost: 20 },
  },
  {
    at: on(9),
    group: { work_item: IMPORT, model: value('model-b'), ...NIGHT },
    spend: { seconds: 3600, tokens: 800_000, cost: 8 },
  },
  ...Array.from({ length: 13 }, (_, index) => ({
    at: on(9 + (index % 3)),
    group: {
      work_item: task(index + 2, `Write the release notes, part ${index + 1}`),
      model: value('model-b'),
      ...(index % 2 ? WORK : NIGHT),
    },
    spend: { seconds: 1800 + index * 60, tokens: 100_000, cost: 1 },
  })),
  {
    at: on(9),
    group: { work_item: noTask, model: value('model-a'), ...WORK },
    spend: { seconds: 5400, tokens: 300_000, cost: 3 },
  },
  {
    at: on(11),
    group: { work_item: unknownTask, model: { id: null, unknown: true } },
    spend: { seconds: 900, tokens: 10_000, cost: 1 },
  },
  {
    at: on(2),
    group: { work_item: IMPORT, model: value('model-a'), ...WORK },
    spend: { seconds: 3600, tokens: 500_000, cost: 5 },
  },
]
export const VALUES = 16
/** The values «All N» counts, as the rail's tile does: the fourteen tasks, no row apart. */
export const TASKS = 14
