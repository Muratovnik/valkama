import { afterEach, describe, expect, it, vi } from 'vitest'

import { accountLabel, resetWords } from '@/shared/lib/accountLabel.ts'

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

const said = (id: string, names: Record<string, string> = {}) =>
  accountLabel(
    { names, profiles: {} },
    { id, weeklyReset: '6T09:00Z' },
    {
      locale: 'en',
      unplaced: (organization) => `${organization}, unplaced`,
      weekly: (organization) => `${organization}, weekly`,
    },
  )

describe('a Codex account, which is its own organization', () => {
  it('is said by its client and id and never by a reset that moves each week', () => {
    expect(said('1a2b3c4d-9/1a2b3c4d-9')).toBe('Codex · 1a2b3c4d')
    expect(said('1a2b3c4d-9/5e6f7a8b-9')).toBe('5e6f7a8b, weekly')
  })

  it('takes the name of its organization or its own', () => {
    expect(said('1a2b3c4d-9/1a2b3c4d-9', { '1a2b3c4d-9': 'Lab' })).toBe('Lab')
    expect(said('1a2b3c4d-9/1a2b3c4d-9', { '1a2b3c4d-9/1a2b3c4d-9': 'Work' })).toBe('Work')
  })
})
