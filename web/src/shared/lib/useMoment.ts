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
  const i18n = useI18n()
  return (from: Date, to: Date): string => {
    const thisYear = from.getFullYear() === new Date().getFullYear()
    const locale = i18n.locale.value
    const formats: Record<string, Intl.DateTimeFormatOptions> = i18n.getDateTimeFormat(locale)
    const format = formats[thisYear ? 'day' : 'activity']
    return new Intl.DateTimeFormat(locale, format).formatRange(from, to)
  }
}
