import { useI18n } from 'vue-i18n'

import { MINUTE, spanWords, spanWordsOf } from '@/shared/lib/timeSpan.ts'

/** Card, list and Volumes compare measured durations before shortening them. */
export function useUsageSpan() {
  const { locale, t } = useI18n()
  const span = (seconds: number) => spanWords(seconds * 1000, spanWordsOf(t))

  /** Restore just the units the two-unit duration hid. Usage is measured in milliseconds. */
  function preciseSpan(seconds: number): string {
    const millis = Math.round(seconds * 1000)
    const minutes = Math.floor(millis / MINUTE) % 60
    const rest = (millis % MINUTE) / 1000
    const parts = seconds >= 60 ? [span(seconds)] : []
    if (seconds >= 86_400 && minutes) parts.push(spanWordsOf(t).minutes(minutes))
    if (rest)
      parts.push(t('time.seconds', { count: new Intl.NumberFormat(locale.value).format(rest) }))
    return parts.join('\u{A0}')
  }

  /** A missing value does not compete with a short, measured interval. */
  const needsPrecision = (first: number, second: number) =>
    first > 0 && second > 0 && first !== second && span(first) === span(second)

  return { span, preciseSpan, needsPrecision }
}
