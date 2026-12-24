/**
 * The periods work is counted by, in the browser's own calendar: today, this week from Monday,
 * the past four weeks, or days of the reader's own. A day starts at the reader's midnight, and a
 * day is named as that calendar names it, `2030-03-04`.
 *
 * Every page on the period bar (`PeriodBar`) and the Work filter's closing period count their
 * days here, so two places never disagree over where this week began. `periodDays` is how a read
 * by days is asked for one: from the first day to the day after the last, which the read does
 * not take in. Reads that use one offset get today's. Volumes sends the changes too. A moment
 * a read is asked for at an offset is written here too (`momentAtOffset`), one way for every read.
 */

import { heldRange } from '@/shared/lib/unbroken.ts'

export const PERIODS = ['today', 'week', 'weeks4', 'custom'] as const
export type Period = (typeof PERIODS)[number]

const DAY = /^\d{4}-\d{2}-\d{2}$/u
const pad = (value: number) => String(value).padStart(2, '0')

/** A day as the browser's calendar names it: `2030-03-04`. */
export const localDay = (day: Date) =>
  `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`

/** The midnight a day's name stands for, in the browser's own time. */
export const dayFrom = (text: string) => {
  const [year, month, date] = text.split('-').map(Number)
  return new Date(year, month - 1, date)
}

/** The day `days` after (or before) `day`, at its midnight. */
export const shiftDays = (day: Date, days: number) =>
  new Date(day.getFullYear(), day.getMonth(), day.getDate() + days)

/**
 * An instant as a moment at an offset, to the second, by default the browser's own at that instant:
 * `2030-03-04T10:00:00+03:00`. A record the store wrote in UTC is said at the offset a read and
 * its time axis are at, so its clock time is the one the axis reads. `offset` is in minutes east
 * of UTC.
 */
export function momentAtOffset(at: number, offset = -new Date(at).getTimezoneOffset()) {
  const wall = new Date(at + offset * 60_000).toISOString().slice(0, 19)
  const size = Math.abs(offset)
  return `${wall}${offset < 0 ? '-' : '+'}${pad(Math.floor(size / 60))}:${pad(size % 60)}`
}

/** A custom period starts with the days already on display, or seven days without a prior period. */
export function customDays(now: Date, current?: PeriodView) {
  if (current?.period === 'custom') return { from: current.from, to: current.to }
  return {
    from: localDay(current ? presetStart(current.period, now) : shiftDays(now, -6)),
    to: localDay(now),
  }
}

/**
 * Days as one range in words, «9–11 Nov», or a single day, their year only where it is not this
 * one, as a moment's, and a line never broken at their dash. Its own formatter rather than a
 * named format of `d()`, which writes no range.
 * Nothing for days that name no period.
 */
export function daysWords(from: string, to: string, locale: string): string {
  if (!dayOf(from) || !dayOf(to) || to < from) return ''
  const [first, last] = [dayFrom(from), dayFrom(to)]
  const now = new Date().getFullYear()
  const thisYear = first.getFullYear() === now && last.getFullYear() === now
  const range = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    year: thisYear ? undefined : 'numeric',
  }).formatRange(first, last)
  return heldRange(range)
}

/** A day a text names, or none where it names something else. */
export const dayOf = (value: unknown) =>
  typeof value === 'string' && DAY.test(value) && localDay(dayFrom(value)) === value ? value : ''

/**
 * The midnight a preset period starts at, on the day of `now`: today's, Monday's of this week, or
 * the one 27 days back for the past four weeks.
 */
export function presetStart(period: Exclude<Period, 'custom'>, now: Date): Date {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const back = { today: 0, week: (midnight.getDay() + 6) % 7, weeks4: 27 }[period]
  return shiftDays(midnight, -back)
}

/** A period as an address holds it: the period, and the days of the reader's own. */
export interface PeriodView {
  /** The first day of the reader's own period, `2030-03-04`; empty for a preset. */
  from: string
  period: Period
  /** The last day of the reader's own period; empty for a preset. */
  to: string
}

type RouteState = Readonly<Record<string, string | number | boolean>>

/** The period an address holds; what it does not hold, or holds wrongly, is `fallback`. */
export function readPeriod(state: RouteState | undefined, fallback: Period): PeriodView {
  const period = PERIODS.find((value) => value === state?.period) ?? fallback
  const custom = period === 'custom'
  return {
    period,
    from: custom ? dayOf(state?.from) : '',
    to: custom ? dayOf(state?.to) : '',
  }
}

/** The address of a period: only what differs from `fallback`. */
export function writePeriod(view: PeriodView, fallback: Period): Record<string, string> {
  const state: Record<string, string> = {}
  if (view.period !== fallback) state.period = view.period
  if (view.period === 'custom') {
    if (view.from) state.from = view.from
    if (view.to) state.to = view.to
  }
  return state
}

/**
 * The days a period is read between, at `now`: from its first day to the day after its last,
 * and the reader's offset from UTC that day, in minutes east. A preset runs to the end of today.
 * Null for days of the reader's own not yet both chosen, or the wrong way round.
 */
export function periodDays(
  view: PeriodView,
  now: Date,
): { from: string; to: string; utcOffset: number } | null {
  const utcOffset = -now.getTimezoneOffset()
  if (view.period === 'custom') {
    return !dayOf(view.from) || !dayOf(view.to) || view.to < view.from
      ? null
      : { from: view.from, to: localDay(shiftDays(dayFrom(view.to), 1)), utcOffset }
  }
  return {
    from: localDay(presetStart(view.period, now)),
    to: localDay(shiftDays(now, 1)),
    utcOffset,
  }
}
