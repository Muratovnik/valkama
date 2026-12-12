/**
 * The work overviewPage.ts serves as usage.
 */
import { noTask, task, value } from '../../fixtures/analytics.ts'
import type { TimedStretch } from '../../fixtures/analytics.ts'
import { WORK_GROUP } from '../../fixtures/quotaSpent.ts'
import type { Served } from '../servedContracts.ts'
import { usageServed } from '../servedUsage.ts'

/** Ten in the morning of a day of November 2026, in the browser's own time. */
export const on = (day: number, hour = 10) => new Date(2026, 10, day, hour)
export const HOUR = 3600

/** A stretch of work on a day: its task, model, role and project, and its hours. */
export function worked(
  day: number,
  workItem: TimedStretch['group']['work_item'],
  [model, role, project]: [string, string, string],
  hours: number,
): TimedStretch {
  return {
    at: on(day),
    group: {
      work_item: workItem,
      model: value(model),
      role: value(role),
      project: value(project),
      ...WORK_GROUP,
    },
    spend: { seconds: hours * HOUR, tokens: hours * 100_000, cost: hours * 2 },
  }
}

export const TASKS = Array.from({ length: 6 }, (_, index) =>
  task(index + 1, `Rework the import of planning documents, part ${index + 1}`),
)

/**
 * This week to Wednesday afternoon, and the same days of the week before. From the week before:
 * MAIN-1 and work on no task fall by four hours each; MAIN-2 rises from a quarter of an hour,
 * MAIN-3 by two hours, MAIN-5 from nothing.
 */
export const WORLD: TimedStretch[] = [
  worked(9, TASKS[0], ['model-a', 'main', 'alpha'], 5),
  worked(9, TASKS[1], ['model-b', 'subagent', 'alpha'], 3),
  worked(10, TASKS[2], ['model-a', 'main', 'beta'], 4),
  worked(10, TASKS[3], ['model-c', 'advisor', 'beta'], 1),
  worked(10, noTask, ['model-a', 'main', 'alpha'], 2),
  worked(11, TASKS[4], ['model-b', 'main', 'gamma'], 2),
  worked(11, TASKS[5], ['model-a', 'subagent', 'gamma'], 1),
  worked(11, TASKS[0], ['model-a', 'main', 'alpha'], 1),
  worked(2, TASKS[0], ['model-a', 'main', 'alpha'], 10),
  worked(2, TASKS[2], ['model-a', 'main', 'beta'], 2),
  worked(3, noTask, ['model-a', 'main', 'alpha'], 6),
  worked(4, TASKS[1], ['model-b', 'subagent', 'alpha'], 0.25),
]

/** MAIN-7, a task of the week before that nobody worked on this week. */
const PART7 = task(7, 'Rework the import of planning documents, part 7')

/**
 * The week with one entry of what changed whose side before or now had nothing, its change shorter
 * or longer beside the words that say so: MAIN-5 rises from nothing by eleven hours, by eighteen
 * and three quarters, or by a five-digit cost (two to the hour), and MAIN-7 falls to nothing by
 * eighteen and three quarters.
 */
export const NOTHING_ON_A_SIDE = {
  'from nothing, + 11 h': [...WORLD, worked(11, TASKS[4], ['model-b', 'main', 'gamma'], 9)],
  'from nothing, + 18 h 45 min': [
    ...WORLD,
    worked(11, TASKS[4], ['model-b', 'main', 'gamma'], 16.75),
  ],
  'from nothing, a five-digit cost': [
    ...WORLD,
    worked(11, TASKS[4], ['model-b', 'main', 'gamma'], 6172.5),
  ],
  'to nothing, − 18 h 45 min': [...WORLD, worked(3, PART7, ['model-b', 'main', 'gamma'], 18.75)],
} satisfies Record<string, TimedStretch[]>

// MAIN-2 needs more than two lines on a phone. MAIN-1 still fits beside its shorter title.
const longTask = task(
  2,
  'Rework the import of planning documents from every project in the workspace, including archived documents and their linked tasks, part 2',
)
export const LONG_TITLE = WORLD.map((row) =>
  row.group.work_item === TASKS[1] ? { ...row, group: { ...row.group, work_item: longTask } } : row,
)

export const served: Served[] = [
  ...usageServed('served/overviewPage.ts LONG_TITLE', LONG_TITLE),
  ...usageServed('served/overviewPage.ts WORLD', WORLD),
  ...Object.entries(NOTHING_ON_A_SIDE).flatMap(([name, world]) =>
    usageServed(`served/overviewPage.ts NOTHING_ON_A_SIDE ${name}`, world),
  ),
]
