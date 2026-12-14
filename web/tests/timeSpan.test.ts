/**
 * The one way the app says how long and how long ago: the two largest units, each
 * counted whole, so a span never reads longer than it was and the second unit keeps
 * what the first leaves out. The expectations are counted by hand from the rule.
 */
import { describe, expect, it } from 'vitest'

import { createAppI18n } from '@/shared/i18n/index.ts'
import { agoWords, spanWords, spanWordsOf } from '@/shared/lib/timeSpan.ts'
import type { SpanWords } from '@/shared/lib/timeSpan.ts'

const words: SpanWords = {
  ago: (time) => `${time} ago`,
  days: (count) => `${count} d`,
  hours: (count) => `${count} h`,
  justNow: 'just now',
  minutes: (count) => `${count} min`,
}

/** The words as read, for a check of the counting: which space joins them is checked below. */
const read = (text: string) => text.replaceAll('\u{A0}', ' ')

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

describe('a span in its two largest units', () => {
  it.each([
    [59 * SECOND, '<1 min'],
    [MINUTE, '1 min'],
    [59 * MINUTE + 59 * SECOND, '59 min'],
    [HOUR, '1 h'],
    [HOUR + 5 * MINUTE, '1 h 5 min'],
    [DAY - 5 * MINUTE, '23 h 55 min'],
    [DAY - MINUTE, '23 h 59 min'],
    [DAY, '1 d'],
    // The second unit counts the hours past the day: none of them is none said, and the minutes
    // after them are no unit of the two.
    [DAY + 54 * MINUTE, '1 d'],
    [DAY + 3 * HOUR, '1 d 3 h'],
    [2 * DAY + 23 * HOUR + 15 * MINUTE, '2 d 23 h'],
    [3 * DAY - SECOND, '2 d 23 h'],
    [3 * DAY, '3 d'],
  ])('%i ms reads %s', (span, expected) => {
    expect(read(spanWords(span, words))).toBe(expected)
  })
})

describe('a compact span in its largest whole unit', () => {
  it.each([
    [MINUTE - 1, '<1 min'],
    [HOUR - 1, '59 min'],
    [DAY - 1, '23 h'],
    [DAY, '1 d'],
    [995 * HOUR, '41 d'],
  ])('%i ms reads %s', (span, expected) => {
    expect(spanWords(span, words, 1)).toBe(expected)
  })
})

describe('a span holds together on a narrow line', () => {
  const glued = spanWordsOf(createAppI18n('en').global.t)

  it.each([
    ['en', 'just now', '9\u{A0}s\u{A0}ago', '2\u{A0}d\u{A0}23\u{A0}h\u{A0}ago'],
    ['ru', 'только что', '9\u{A0}с\u{A0}назад', '2\u{A0}дн.\u{A0}23\u{A0}ч\u{A0}назад'],
  ] as const)('keeps the age and its ending together in %s', (locale, recent, short, long) => {
    const { t } = createAppI18n(locale).global
    const age = spanWordsOf(t)
    const seconds = (count: number) => t('analytics.time.seconds', { count })
    expect(agoWords(0, 9 * SECOND, age)).toBe(recent)
    expect(agoWords(0, 9 * SECOND, { ...age, seconds })).toBe(short)
    expect(agoWords(0, 2 * DAY + 23 * HOUR, age)).toBe(long)
  })

  it.each([
    [2 * DAY + 23 * HOUR, '2\u{A0}d\u{A0}23\u{A0}h'],
    [HOUR + 5 * MINUTE, '1\u{A0}h\u{A0}5\u{A0}min'],
  ])('%i ms has no space a line may break at', (span, expected) => {
    expect(spanWords(span, glued)).toBe(expected)
  })
})

describe('how long ago', () => {
  const now = Date.parse('2026-08-13T08:30:00Z')

  it('under a minute is just now, and a minute is a span', () => {
    expect(agoWords(now - 59 * SECOND, now, words)).toBe('just now')
    expect(agoWords(now - MINUTE, now, words)).toBe('1 min ago')
  })

  it('under a minute counts its whole seconds where the words have them, under a second not', () => {
    const counted = { ...words, seconds: (count: number) => `${count} s` }
    expect(agoWords(now - 40 * SECOND, now, counted)).toBe('40 s ago')
    expect(agoWords(now - 59 * SECOND - 999, now, counted)).toBe('59 s ago')
    expect(agoWords(now - 999, now, counted)).toBe('just now')
    expect(agoWords(now - MINUTE, now, counted)).toBe('1 min ago')
  })

  it('2.97 days is 2 days and 23 hours, neither 2 days nor 3', () => {
    expect(read(agoWords(Date.parse('2026-08-10T09:15:00Z'), now, words))).toBe('2 d 23 h ago')
  })
})
