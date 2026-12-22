import { afterEach, expect, it, vi } from 'vitest'

import { fetchWaits } from '@/shared/api/analyticsWaitsApi.ts'

import { task, value } from './fixtures/analytics.ts'
import { requestUrl } from './support/request.ts'

afterEach(() => vi.unstubAllGlobals())

const period = {
  from: '2026-11-29T00:00:00.000Z',
  to: '2026-12-06T00:00:00.000Z',
}
const report = {
  ...period,
  by: 'tool',
  scope: 'items',
  coverage: { current: 1, total: 2 },
  seconds_by_state: { model: 4, tool: 10 },
  groups: [
    {
      count: 3,
      group: 'shell',
      held: 10,
      held_background: null,
      holding_measured: 2,
      longest: [
        {
          agent_id: null,
          at: '2026-12-01T10:00:04.000Z',
          call_id: 'call-2',
          held: 7,
          ran: 15,
          session_id: 'session-1',
          state: null,
          work_item_id: 'item-2',
        },
      ],
      median: 5,
      p90: 7,
      person: null,
      ran: 47,
      subject: null,
    },
  ],
}

it('passes the scope and usage filters and preserves waiting measurements', async () => {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ interface_version: 'valkama-analytics-api', waits: report }))
  vi.stubGlobal('fetch', fetchMock)
  const answer = await fetchWaits({
    ...period,
    by: 'tool',
    filters: { model: ['model-a', null], project: ['second'] },
    selection: { scope: 'items', references: ['DEMO-1', 'DEMO-2'] },
    space: 'DEMO',
    utcOffset: 180,
  })

  const url = new URL(requestUrl(fetchMock.mock.calls[0]?.[0] ?? ''), 'https://example.test')
  expect(url.pathname).toBe('/api/analytics/waits')
  expect(Object.fromEntries(url.searchParams)).toEqual({
    ...period,
    by: 'tool',
    scope: 'items',
    id: 'DEMO-1,DEMO-2',
    model: 'model-a',
    none: 'model',
    project: 'second',
    space: 'DEMO',
    utc_offset: '180',
  })
  expect(answer).toEqual(report)
})

it('reads the waits by work with their task, their session and the person’s part', async () => {
  const [tool] = report.groups
  if (!tool) throw new Error('the report names no group')
  const byWork = {
    ...report,
    by: 'work',
    groups: [
      {
        ...tool,
        longest: tool.longest.map((one) => ({ ...one, state: 'human.question' })),
        person: { answer: 7, message: 0 },
        subject: { executor: value('session-1'), work_item: task(1, 'One') },
      },
    ],
  }
  vi.stubGlobal(
    'fetch',
    vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json({ interface_version: 'valkama-analytics-api', waits: byWork }),
      ),
  )
  expect(await fetchWaits({ ...period, by: 'work', filters: {}, utcOffset: 0 })).toEqual(byWork)
})

it('uses the entire selected period when there is no narrower scope', async () => {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      interface_version: 'valkama-analytics-api',
      waits: { ...report, scope: 'all' },
    }),
  )
  vi.stubGlobal('fetch', fetchMock)
  const answer = await fetchWaits({ ...period, by: 'tool', filters: {}, utcOffset: 0 })
  const parameters = new URL(requestUrl(fetchMock.mock.calls[0]?.[0] ?? ''), 'https://example.test')
    .searchParams
  expect(parameters.has('scope')).toBe(false)
  expect(parameters.has('id')).toBe(false)
  expect(answer.scope).toBe('all')
})
