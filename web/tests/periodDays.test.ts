/** Days as one range in words: their year only where it is not this one. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { customDays, daysWords } from '@/shared/lib/periodDays.ts'

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2031, 2, 12, 12) })
})
afterEach(() => {
  vi.useRealTimers()
})

/** `Intl` parts a range with thin spaces. */
const plain = (words: string) => words.replaceAll(/\s/gu, ' ')

describe('days in words', () => {
  it('names a range, one day, and the year of days not of this one', () => {
    expect(plain(daysWords('2031-03-10', '2031-03-12', 'en'))).toBe('Mar 10 – 12')
    expect(plain(daysWords('2031-03-12', '2031-03-12', 'en'))).toBe('Mar 12')
    expect(plain(daysWords('2030-12-30', '2031-01-02', 'en'))).toBe('Dec 30, 2030 – Jan 2, 2031')
  })

  it('names nothing for days that name no period', () => {
    for (const [from, to] of [
      ['', '2031-03-12'],
      ['2031-03-12', ''],
      ['2031-03-12', '2031-03-10'],
      ['2031-02-30', '2031-03-10'],
    ])
      expect(daysWords(from, to, 'en')).toBe('')
  })
})

describe('days of the reader’s own', () => {
  it('begin as those of the period on show', () => {
    const now = new Date()
    const shown = (period: 'today' | 'week' | 'weeks4') =>
      customDays(now, { from: '', period, to: '' })
    expect(shown('today')).toEqual({ from: '2031-03-12', to: '2031-03-12' })
    expect(shown('week')).toEqual({ from: '2031-03-10', to: '2031-03-12' })
    expect(shown('weeks4')).toEqual({ from: '2031-02-13', to: '2031-03-12' })
  })
})
