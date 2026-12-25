/**
 * How long something took, in the one way the app says it: the
 * two largest units, each counted whole — `2 d 23 h`, `1 h 5 min`, `29 min`. A unit is
 * never rounded up, so a span never reads longer than it was, and the second unit keeps
 * what the first leaves out to under one of its own: 2.97 days is `2 d 23 h`, not
 * «2 days» and not «3 days». Under a minute uses the unit's short form, `<1 min` or `<1 мин`.
 */

const SECOND = 1000
/** The least span a figure counts, in milliseconds: under it a span reads `<1 min`. */
export const MINUTE = 60 * SECOND
export const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** The catalog's words for a span, handed in so this stays pure. */
export interface SpanWords {
  /** Instead of «ago» for a span under a minute. */
  justNow: string
  /** `{time} ago`, around a span. */
  ago: (time: string) => string
  days: (count: number) => string
  hours: (count: number) => string
  minutes: (count: number) => string
  /** A span under a minute in whole seconds, said instead of «just now» where it is given. */
  seconds?: (count: number) => string
}

/** The dictionary's span words (`time.*`) through a component's own `t`. */
export function spanWordsOf(
  t: (key: string, values?: Record<string, unknown>) => string,
): SpanWords {
  return {
    ago: (time) => t('time.ago', { time }),
    days: (count) => t('time.days', { count }),
    hours: (count) => t('time.hours', { count }),
    justNow: t('time.justNow'),
    minutes: (count) => t('time.minutes', { count }),
  }
}

/**
 * What stands between two units: a space no line breaks at, as the catalog's own words
 * keep a number with its unit, so «2 дн.» never ends a line that «23 ч» starts.
 */
const BETWEEN_UNITS = '\u{A0}'

/** The larger unit, and the smaller one where it counts anything. */
const units = (larger: string, smaller: string) =>
  [larger, smaller].filter(Boolean).join(BETWEEN_UNITS)

/** A span in its two largest units, or just the largest on a compact mark or status line. */
export function spanWords(milliseconds: number, words: SpanWords, unitCount: 1 | 2 = 2): string {
  if (milliseconds < MINUTE) return `<${words.minutes(1)}`
  const days = Math.floor(milliseconds / DAY)
  const hours = Math.floor((milliseconds % DAY) / HOUR)
  const minutes = Math.floor((milliseconds % HOUR) / MINUTE)
  if (days > 0)
    return units(words.days(days), unitCount === 2 && hours > 0 ? words.hours(hours) : '')
  if (hours > 0)
    return units(words.hours(hours), unitCount === 2 && minutes > 0 ? words.minutes(minutes) : '')
  return words.minutes(minutes)
}

/**
 * How long ago a moment was, from `now`, in its largest unit alone: an age is read at a glance,
 * and the moment itself is a hint away. A duration keeps both units. Under a minute is «just now», or its whole seconds where
 * the words count them, and under a second is «just now» either way.
 */
export function agoWords(at: number, now: number, words: SpanWords): string {
  const span = now - at
  if (span >= MINUTE) return words.ago(spanWords(span, words, 1))
  const seconds = Math.floor(span / SECOND)
  return words.seconds && seconds > 0 ? words.ago(words.seconds(seconds)) : words.justNow
}
