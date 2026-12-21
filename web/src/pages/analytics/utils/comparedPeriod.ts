/**
 * The period a view's figures are compared with, when the read's own `compare` — the period of
 * the same length right before — would compare unlike days.
 *
 * «This week» runs from Monday to now, so the period of its length right before it is the end of
 * the week before: Wednesday afternoon would be held against Friday to Sunday. It is compared
 * with the same days of the week before instead, from that Monday's midnight to the same weekday
 * and time, each in the browser's own time. «Today» is read as its whole day, its hours still to
 * come empty, so the read's own comparison would hold the hours so far against the whole of
 * yesterday: it is compared with the same hours of yesterday instead, from its midnight to the
 * same time. «Now» is compared with the hour before it, an hour earlier minute for minute, so
 * each minute is outlined by the minute an hour before it; the read's own period of the same
 * length right before would start a few seconds into a minute. A fixed date that is still running follows today.
 * Other custom periods and four weeks keep the preceding total. Daily columns compare only
 * the hours shared by both days.
 *
 * The read writes a period's bounds at the offset it is asked at, and the page names the period
 * by them. That week is asked at the offset its own Monday had, and yesterday at its own, not
 * today's: in the week after a change of time, today's offset would write that Monday's midnight
 * as eleven the evening before or one in the morning, and the words would name a day early or
 * late. For the same reason the period never runs past the end of the day it ends on at that
 * offset: on the Sunday the clocks went back, the last hour of the day lies past midnight at the
 * summer offset, and a period ending in it would be named by the Monday after. Nor does it end
 * before that day has begun there: where the clocks went forward in the middle of that week, the
 * first hour of each day after is still the day before at the Monday's offset, and a period
 * ending in it would be named by the day before; it ends a second into the day instead. Either
 * way the period moves by no more than the hour the clocks did, and that second.
 */
import { isCurrentDay, periodBounds } from '@/pages/analytics/utils/analyticsPeriod.ts'
import type { PeriodBounds } from '@/pages/analytics/utils/analyticsPeriod.ts'

import type { AnalyticsView } from '@/shared/api/analyticsAddress.ts'
import type { Usage } from '@/shared/api/analyticsApi.ts'
import { shiftDays } from '@/shared/lib/periodDays.ts'

const WEEK = 7
const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** A moment of a period an hour earlier. */
const hourBefore = (moment: string) => new Date(Date.parse(moment) - HOUR).toISOString()

/**
 * The period `days` before the one up to `now` that started `into` days before today: from the
 * midnight of its first day, at the offset that midnight had, to the same time of day `days`
 * before now, held inside that day at that offset.
 */
function sameTimeBefore(now: Date, into: number, days: number): PeriodBounds {
  const first = shiftDays(now, -into - days)
  const utcOffset = -first.getTimezoneOffset()
  const sameMoment = new Date(now)
  sameMoment.setDate(now.getDate() - days)
  /** That day's own midnight at the offset the period is asked at, and the midnight after it. */
  const dayStart =
    Date.UTC(sameMoment.getFullYear(), sameMoment.getMonth(), sameMoment.getDate()) -
    utcOffset * MINUTE
  const dayEnd = dayStart + DAY
  const to = Math.min(Math.max(sameMoment.getTime(), dayStart + SECOND), dayEnd)
  return { from: first.toISOString(), to: new Date(to).toISOString(), utcOffset }
}

/**
 * The same days of the week before for «this week» at `now`, the same hours of yesterday for
 * «today», and the hour before for «now»; null for any other period.
 */
export function comparedPeriod(view: AnalyticsView, now: Date): PeriodBounds | null {
  if (view.period === 'now') {
    const hour = periodBounds(view, now)
    return hour && { ...hour, from: hourBefore(hour.from), to: hourBefore(hour.to) }
  }
  if (isCurrentDay(view, now)) return sameTimeBefore(now, 0, 1)
  if (view.period !== 'week') return null
  return sameTimeBefore(now, (now.getDay() + 6) % 7, WEEK)
}

/**
 * The period an answer's figures are compared with, as a read asks for it, so anything else on
 * the page that stands for «the period before» reads that period and no other: the one
 * `comparedPeriod` named (`named`), or else the period the read itself compared with, cut at the
 * offset the answer was asked at (`asked`). None when the answer holds no comparison.
 */
export function comparedBounds(
  usage: Usage,
  asked: PeriodBounds,
  named: PeriodBounds | null,
): PeriodBounds | null {
  const { comparison } = usage
  return comparison ? (named ?? { ...comparison.period, utcOffset: asked.utcOffset }) : null
}
