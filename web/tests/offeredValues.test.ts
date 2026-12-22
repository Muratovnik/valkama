/**
 * The values a filter offers (`offeredRows`). The oracle is the requirement: a filter by a goal
 * takes in the work under it, so a goal whose own rows hold nothing is offered all the same, in
 * its place by that work's time, and a read that names no goal offers its rows as they came.
 */
import { expect, it } from 'vitest'

import { offeredRows } from '@/pages/analytics/utils/usageValues.ts'

import { task, usageAnswer } from './fixtures/analytics.ts'

const { usage } = usageAnswer({
  first: new Date(2026, 10, 9),
  days: 1,
  groupBy: ['work_item'],
  stretches: [
    { day: 0, group: { work_item: task(1, 'One') }, spend: { seconds: 7200 } },
    { day: 0, group: { work_item: task(2, 'Two') }, spend: { seconds: 1800 } },
  ],
})
const offered = (trees: typeof usage.trees) =>
  offeredRows({ ...usage, trees }).map((row) => row.group.work_item?.reference)

it('offer a goal with no work of its own at its subtasks’ time among the tasks', () => {
  expect(offered([{ item: task(9, 'Goal'), agent_seconds: 3600 }])).toEqual([
    'MAIN-1',
    'MAIN-9',
    'MAIN-2',
  ])
})

it('offer the rows as they came where no goal stands over them', () => {
  expect(offered([])).toEqual(['MAIN-1', 'MAIN-2'])
  expect(offered(undefined)).toEqual(['MAIN-1', 'MAIN-2'])
})
