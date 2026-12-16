import { describe, expect, it } from 'vitest'

import { periodBounds } from '@/pages/analytics/utils/analyticsPeriod.ts'

import { readAddress } from '@/shared/api/analyticsAddress.ts'

describe('the local calendar in a restored period', () => {
  it.each(['2026-13-01', '2026-02-29', '2026-04-31', '2026-00-15'])(
    'drops %s in days and minutes',
    (day) => {
      const days = readAddress({ period: 'custom', from: day, to: '2027-01-01' })
      expect(days.from).toBe('')
      expect(periodBounds(days, new Date())).toBeNull()
      expect(
        readAddress({ period: 'custom', from: `${day}T00:01`, to: '2027-01-01T10:00' }),
      ).toMatchObject({ from: '', to: '' })
    },
  )

  it('keeps leap day and both local minutes across midnight', () => {
    const days = readAddress({ period: 'custom', from: '2028-02-29', to: '2028-02-29' })
    expect(periodBounds(days, new Date())).toMatchObject({ from: '2028-02-29', to: '2028-03-01' })
    const span = readAddress({ period: 'custom', from: '2028-02-29T23:59', to: '2028-03-01T00:01' })
    expect(periodBounds(span, new Date())).toMatchObject({
      from: new Date(2028, 1, 29, 23, 59).toISOString(),
      to: new Date(2028, 2, 1, 0, 1).toISOString(),
    })
  })
})
