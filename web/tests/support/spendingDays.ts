/**
 * The days of the spending chart as its tests read them: a week of tasks, who worked each day,
 * and the chart mounted over them with its table.
 */
import { mount } from '@vue/test-utils'

import SpendingDays from '@/pages/analytics/components/SpendingDays.vue'
import type { AccountsRead } from '@/pages/analytics/composables/useUsageRead.ts'

import type { Measure } from '@/shared/api/analyticsAddress.ts'
import type { Usage } from '@/shared/api/analyticsApi.ts'
import PeriodColumnsTable from '@/shared/ui/PeriodColumnsTable.vue'

import { seatValue, task, usageAnswer } from '../fixtures/analytics.ts'
import type { Stretch } from '../fixtures/analytics.ts'
import { analyticsI18n } from './analyticsReads.ts'
import { showView } from './chartViews.ts'

export const MONDAY = new Date(2026, 10, 9)
/** Wednesday afternoon: Monday and Tuesday are over, Wednesday is not. */
export const WEDNESDAY = new Date(2026, 10, 11, 14, 30)

/** Seven tasks over three days, the largest first, so five are named and two fold. */
export const STRETCHES: Stretch[] = Array.from({ length: 7 }, (_, index) => ({
  day: index % 3,
  group: { work_item: task(index + 1, `Task ${index + 1}`) },
  spend: { seconds: (7 - index) * 3600, tokens: 100, cost: 0.1 },
}))

export const week = (stretches: readonly Stretch[] = STRETCHES) =>
  usageAnswer({ first: MONDAY, days: 3, end: WEDNESDAY, groupBy: ['work_item'], stretches }).usage

/** Two accounts of one organization, and its work no reading places on an account. */
export const A = 'org-a/acc-a'
export const B = 'org-a/acc-b'
export const UNPLACED = 'org-a/'

export const worked = (day: number, account: string, hours: number): Stretch => ({
  day,
  group: { seat: seatValue(account) },
  spend: { seconds: hours * 3600 },
})

/** Who worked each day: a; a; nobody; b; a and b. */
export function byAccount(): Usage {
  return usageAnswer({
    first: MONDAY,
    days: 5,
    groupBy: ['seat'],
    stretches: [
      worked(0, A, 1),
      worked(1, A, 2),
      worked(3, B, 1),
      worked(4, A, 2),
      worked(4, B, 1),
    ],
  }).usage
}

/** A week after the five days below, so none of them is still running. */
export const AFTER = new Date(2026, 10, 20)

/**
 * What each day says: the name of what pressing it does, and what it holds, in its hint, which
 * the hint host also gives a screen reader as the day's description.
 */
export function spokenDays(days: ReturnType<typeof mount>) {
  return days.findAll('.period-column').map((day) => ({
    name: day.attributes('aria-label') ?? '',
    holds: day.attributes('data-tooltip') ?? '',
  }))
}

/** One task worked on the days the accounts did: Wednesday is quiet. */
export const fiveDays = () =>
  usageAnswer({
    first: MONDAY,
    days: 5,
    groupBy: ['work_item'],
    stretches: [0, 1, 3, 4].map((day) => ({
      day,
      group: { work_item: task(1, 'One') },
      spend: { seconds: 3600 },
    })),
  }).usage

export function mountDays(
  usage: Usage,
  options: { accounts?: AccountsRead; measure?: Measure; readAt?: Date } = {},
  locale: 'en' | 'ru' = 'en',
) {
  return mount(SpendingDays, {
    props: {
      usage,
      by: 'work_item',
      measure: options.measure ?? 'time',
      readAt: options.readAt ?? WEDNESDAY,
      accounts: options.accounts ?? 'loading',
    },
    global: { plugins: [analyticsI18n(locale)] },
  })
}

/** The days' table, as a reader opens it by the chart's switch. */
export async function daysTable(days: ReturnType<typeof mountDays>) {
  await showView(days, '.spending-days', 'Table')
  return days.getComponent(PeriodColumnsTable)
}
