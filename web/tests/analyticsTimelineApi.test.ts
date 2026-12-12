import { afterEach, expect, it, vi } from 'vitest'

import { fetchTimeline } from '@/shared/api/analyticsTimelineApi.ts'

import { requestUrl } from './support/request.ts'

afterEach(() => vi.unstubAllGlobals())

it('asks for selected cards and the project within their space', async () => {
  const values = ['DEMO-12', '00000000-0000-4000-8000-000000000034']
  const payload = {
    interface_version: 'valkama-analytics-api',
    timeline: {
      scope: 'items',
      from: '2026-11-29T00:00:00.000Z',
      to: '2026-12-06T00:00:00.000Z',
      tracks: [],
      coverage: { current: 0, total: 0, unavailable: {} },
      item_strips: [],
      items: {},
      client_limits: {},
      seconds_by_state: {},
      agent_seconds: 0,
      timeline_agent_seconds: 0,
      unread_agent_seconds: 0,
      more_tracks: { count: 0, seconds_by_state: {} },
      idle_folds: [],
    },
  }
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json(payload))
  vi.stubGlobal('fetch', fetchMock)

  const answer = await fetchTimeline({
    selection: { scope: 'items', references: values },
    from: payload.timeline.from,
    to: payload.timeline.to,
    utcOffset: 180,
    width: 384,
    space: 'DEMO',
    projectId: 'sample',
  })
  const url = new URL(requestUrl(fetchMock.mock.calls[0]?.[0] ?? ''), 'https://example.test')
  expect(url.pathname).toBe('/api/analytics/timeline')
  expect(url.searchParams.getAll('id')).toEqual([values.join(',')])
  expect(url.searchParams.get('space')).toBe('DEMO')
  expect(url.searchParams.get('project')).toBe('sample')
  expect(answer.scope).toBe('items')
})
