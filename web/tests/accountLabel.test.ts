import { afterEach, describe, expect, it, vi } from 'vitest'

import { resetWords } from '@/shared/lib/accountLabel.ts'

describe('a weekly account label with no dated reading', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it.each<[string, string, string, [string, string]]>([
    ['Europe/London', '2026-07-01T22:59Z', '3T23:00Z', ['Thu 00:00', 'чт 00:00']],
    ['Europe/London', '2026-01-07T22:59Z', '3T23:00Z', ['Wed 23:00', 'ср 23:00']],
    ['Europe/London', '2026-03-22T01:31Z', '7T01:30Z', ['Sun 02:30', 'вс 02:30']],
    ['Europe/London', '2026-10-25T00:30Z', '7T01:30Z', ['Sun 01:30', 'вс 01:30']],
    ['Europe/Moscow', '2026-07-01T22:59Z', '7T23:30Z', ['Mon 02:30', 'пн 02:30']],
  ])('localizes the next UTC slot in %s from %s', (zone, now, slot, [en, ru]) => {
    vi.stubEnv('TZ', zone)
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) })
    expect(resetWords(slot, 'en')).toBe(en)
    expect(resetWords(slot, 'ru')).toBe(ru)
  })
})
