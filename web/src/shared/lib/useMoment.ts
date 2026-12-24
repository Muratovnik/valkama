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
