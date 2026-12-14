import { expect, it } from 'vitest'

import {
  DEFAULT_VIEW,
  readAddress,
  TIMELINE_SECTION,
  timelineSelection,
} from '@/shared/api/analyticsAddress.ts'
import type { AnalyticsView } from '@/shared/api/analyticsAddress.ts'
import { roundTripPlatformRoute } from '@/shared/api/platformRoute.ts'

import { throughTheAddress } from './support/analyticsAddress.ts'

const ITEM = '00000000-0000-4000-8000-000000000012'

it.each([239, 240, 241])('allows %i characters only where the address can carry them', (size) => {
  const entry = 'a'.repeat(size)
  const roundTrip = (moduleId: string, key: string) =>
    roundTripPlatformRoute({
      module_id: moduleId,
      scope: { kind: 'global' },
      state: { [key]: entry },
    })
  expect(roundTrip('analytics', 'timeline').state?.timeline).toBe(entry)
  for (const [moduleId, key] of [
    ['analytics', 'filters'],
    ['planning', 'timeline'],
    ['other', 'timeline'],
  ] as const) {
    if (size <= 240) expect(roundTrip(moduleId, key).state?.[key]).toBe(entry)
    else expect(() => roundTrip(moduleId, key)).toThrow('string value is too long')
  }
})

it('keeps the timeline scope and its selected cards in a pasted Analytics address', () => {
  const timeline = timelineSelection('items', ['DEMO-12', ITEM, 'DEMO-12'])
  const view: AnalyticsView = {
    ...DEFAULT_VIEW,
    by: TIMELINE_SECTION,
    open: true,
    timeline: timeline ?? undefined,
  }
  expect(throughTheAddress(view)).toEqual(view)
  expect(timeline?.references).toEqual(['DEMO-12', ITEM])
  expect(
    readAddress({ by: TIMELINE_SECTION, timeline: '{"scope":"session","references":["a","b"]}' })
      .timeline,
  ).toBeUndefined()
})

it('keeps the agent and call when a wait example link is pasted', () => {
  const view: AnalyticsView = {
    ...DEFAULT_VIEW,
    by: TIMELINE_SECTION,
    timeline: {
      scope: 'session',
      references: ['demo-session'],
      focus: { agentId: 'demo-worker', callId: 'call-7' },
    },
    timelineMoment: '2026-11-29T11:23:00.000Z',
  }
  expect(throughTheAddress(view)).toEqual(view)
})
