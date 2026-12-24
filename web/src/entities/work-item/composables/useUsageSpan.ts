import { useI18n } from 'vue-i18n'

import { MINUTE, spanWords, spanWordsOf } from '@/shared/lib/timeSpan.ts'

/**
 * How the card, the list and Volumes write a measured duration: in one form everywhere, two units,
 * whatever stands beside it. What the two units leave out is a hint's to say (`preciseSpan`).
 */
export function useUsageSpan() {
  const { n, t } = useI18n()
  const span = (seconds: number) => spanWords(seconds * 1000, spanWordsOf(t))

  /** Restore just the units the two-unit duration hid. Usage is measured in milliseconds. */
  function preciseSpan(seconds: number): string {
    const millis = Math.round(seconds * 1000)
    const minutes = Math.floor(millis / MINUTE) % 60
    const rest = (millis % MINUTE) / 1000
    const parts = seconds >= 60 ? [span(seconds)] : []
    if (seconds >= 86_400 && minutes) parts.push(spanWordsOf(t).minutes(minutes))
    if (rest) parts.push(t('time.seconds', { count: n(rest) }))
    return parts.join('\u{A0}')
  }

  return { span, preciseSpan }
}
