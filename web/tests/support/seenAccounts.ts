/** Accounts from usage, quota, and older names outside both current reads. */
import type { QuotaAccount } from '@/shared/api/analyticsApi.ts'

import { seatValue } from '../fixtures/analytics.ts'
import { quotaAnswer, quotaAt } from '../fixtures/quota.ts'

export const MAIN = 'f0f0f0f0-1111-4222-8333-444455556666'
export const SIDE = '9c0de5b1-1111-4222-8333-444455556666'
export const OLD = '00aa11bb-1111-4222-8333-444455556666'
/** Two accounts of the main organization, one the quota alone read, and the side's weekly one. */
export const A = `${MAIN}/a1a1a1a1-2222-4333-8444-555566667777`
export const B = `${MAIN}/b2b2b2b2-2222-4333-8444-555566667777`
export const C = `${MAIN}/c3c3c3c3-2222-4333-8444-555566667777`
export const WEEKLY = `${SIDE}/weekly:4T09:00Z`
export const FORMER = `${OLD}/d4d4d4d4-2222-4333-8444-555566667777`
export const TODAY = new Date(2026, 10, 12, 15, 0)

/**
 * Twenty hours of this week: fifteen on A, whose week resets on Monday at 09:00 UTC, three on B,
 * one of the main organization's on no known account, and one on the side's weekly account, under
 * which two accounts may run.
 */
export const STRETCHES = [
  {
    at: new Date(2026, 10, 10, 9),
    group: { seat: seatValue(A, { weeklyReset: '1T09:00Z' }) },
    spend: { seconds: 15 * 3600 },
  },
  { at: new Date(2026, 10, 10, 9), group: { seat: seatValue(B) }, spend: { seconds: 3 * 3600 } },
  {
    at: new Date(2026, 10, 11, 9),
    group: { seat: seatValue(`${MAIN}/`) },
    spend: { seconds: 3600 },
  },
  {
    at: new Date(2026, 10, 11, 9),
    group: { seat: seatValue(WEEKLY, { shared: true }) },
    spend: { seconds: 3600 },
  },
]

/** An account of the main organization as the quota's answer names it, with no window read. */
const entry = (id: string): QuotaAccount => ({
  account: id,
  organization: MAIN,
  account_uuid: id.slice(MAIN.length + 1),
  weekly_reset: '2T15:00Z',
  shared: false,
  plan: null,
  name: null,
  organization_name: null,
  no_source: false,
  unread_time_share: null,
  windows: [],
})

/** The quota's answer: B, whose work the year saw, and C, which it read and the year did not. */
export const quota = () => quotaAnswer({ ...quotaAt(TODAY), accounts: [entry(B), entry(C)] })
