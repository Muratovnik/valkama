import { useI18n } from 'vue-i18n'

import { useMoment } from '@/shared/lib/useMoment.ts'

/** How far from now a day of a month still names the nearest one: today's own comes in a year. */
const NEAREST = 364 * 24 * 60 * 60 * 1000

/**
 * A day as the owner reads it, in the reader's own zone unless another is named. One a year away
 * or more is said with its year: «until March 1» read as the nearest March. Russian ends such a
 * day with «г.», which is left out: a sentence the day ended had two full stops.
 */
export function useDayWords(): (date: Date, timeZone?: string) => string {
  const { d } = useI18n()
  return (date, timeZone) => {
    const far = Math.abs(date.valueOf() - Date.now()) > NEAREST
    return d(date, {
      day: 'numeric',
      month: 'long',
      ...(far ? { year: 'numeric' } : {}),
      ...(timeZone ? { timeZone } : {}),
    }).replace(/\sг\.$/u, '')
  }
}

/**
 * A moment work is put off until, as the owner reads it. A day comes back at its midnight in UTC,
 * so it is said as that day (`useDayWords`), wherever the reader is; a time is said as the
 * reader's own clock has it. A value that is no moment is said as it came.
 */
export function usePutOffDay(): (value: string) => string {
  const moment = useMoment()
  const day = useDayWords()
  return (value) => {
    const date = new Date(value)
    if (Number.isNaN(date.valueOf())) return value
    const midnight = date.getUTCHours() === 0 && date.getUTCMinutes() === 0
    return midnight ? day(date, 'UTC') : moment(date)
  }
}
