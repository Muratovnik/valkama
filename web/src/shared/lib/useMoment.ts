import { useI18n } from 'vue-i18n'

/**
 * A moment as every place writes one: its day and its time, and the year only where it is another
 * one, «24 Dec, 05:17», «24 Dec 2025, 05:17». A value that is no moment is said as it came, and
 * none is said by nothing.
 */
export function useMoment() {
  const { d } = useI18n()
  return (value: Date | number | string | null | undefined): string => {
    if (value === null || value === undefined || value === '') return ''
    const date = new Date(value)
    if (Number.isNaN(date.valueOf())) return String(value)
    return d(date, date.getFullYear() === new Date().getFullYear() ? 'day' : 'activity')
  }
}

/** A stretch between two moments, their day once where both fall on it: «24 Dec, 05:17–06:02». */
export function useMomentSpan() {
  const { getDateTimeFormat, locale } = useI18n()
  return (from: Date, to: Date): string => {
    const thisYear = from.getFullYear() === new Date().getFullYear()
    const formats: Record<string, Intl.DateTimeFormatOptions> = getDateTimeFormat(locale.value)
    const format = formats[thisYear ? 'day' : 'activity']
    return new Intl.DateTimeFormat(locale.value, format).formatRange(from, to)
  }
}
