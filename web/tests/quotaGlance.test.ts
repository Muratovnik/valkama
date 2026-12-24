/**
 * The page's tiles and the icon by the clock name the tightest window by one rule. The icon's
 * answer is the server's (`server/analytics/quota_glance.py`), so both sides are held to one order
 * of windows, kept in `fixtures/quotaTightness.json`.
 */
import { describe, expect, it } from 'vitest'

import { tightest } from '@/pages/analytics/utils/quotaFigures.ts'

import type { Quota } from '@/shared/api/analyticsApi.ts'

import rule from './fixtures/quotaTightness.json'

type Kept = (typeof rule.windows)[number]
const FRESH_FOR = 900
const ago = (seconds: number) => new Date(Date.parse(rule.now) - seconds * 1000).toISOString()
/** When a window was last read: now, half an hour ago, or two days ago where nobody works under it. */
const readAt = ({ idle, state }: Kept) => {
  if (idle) return ago(2 * 86_400)
  return state === 'fresh' ? rule.now : ago(2 * FRESH_FOR)
}

/** An answer of the quota read with one account for each window. */
function answer(windows: Kept[]) {
  return {
    now: rule.now,
    utc_offset: 0,
    fresh_for_seconds: FRESH_FOR,
    poll: { on: false, only: [] },
    accounts: windows.map((window, index) => ({
      account: String(index),
      windows: [
        {
          kind: window.kind,
          model: null,
          state: window.state,
          forecast: window.forecast,
          readings: [],
          resets_at: rule.resets_at[window.kind as 'five_hour' | 'week'],
          latest: {
            at: readAt(window),
            source: 'statusline',
            used_percent: window.used_percent,
          },
        },
      ],
    })),
  } as unknown as Quota
}

describe('the tightest window', () => {
  it.each([
    ['quota_five_hour', 'five_hour', 4],
    ['quota_week', 'week', 9],
  ] as const)('keeps the order the icon keeps (%s)', (section, kind, size) => {
    const windows = rule.windows.filter((window) => window.kind === kind)
    expect(windows).toHaveLength(size)
    for (const [index, tighter] of windows.slice(0, -1).entries()) {
      const looser = windows[index + 1] as Kept
      const chosen = [
        [tighter, looser],
        [looser, tighter],
      ].map((pair) => {
        const found = tightest(answer(pair), section, Date.parse(rule.now))
        return pair[Number(found?.account.account)]
      })
      expect(chosen).toEqual([tighter, tighter])
    }
  })
})
