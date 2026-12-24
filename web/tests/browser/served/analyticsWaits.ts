import type { Page } from '@playwright/test'

import type { UsageGroupValue } from '@/shared/api/analyticsApi.ts'

import { task, value } from '../../fixtures/analytics.ts'
import { asPersonsBrowser } from '../personBrowser.ts'
import { workItemRef } from '../planningFixtures.ts'
import type { DrivenRoutes } from '../servedRoutes.ts'

const AT = '2026-11-11T12:30:04.000Z'
export const SESSION = '77777777-7777-4777-8777-777777777777'
export const ACTOR = 'worker-2'
export const MOMENT = Date.parse(AT)
const TOTALS = { model: 64.1, tool: 160.25 }
const REPORT = { interface_version: 'valkama-analytics-api' }
const RANGE = { from: '2026-11-11T00:00:00.000Z', to: '2026-11-12T00:00:00.000Z' }

// Different runs can supply the same call key, even within a session.
const track = (agent: string, tool: string) => ({
  id: agent,
  session_id: SESSION,
  client: 'codex',
  agent_id: agent,
  agent_label: null,
  parent_id: null,
  segments: [
    {
      start: MOMENT,
      end: MOMENT + 7000,
      seconds: 7,
      state: 'tool',
      work_item_id: null,
      provisional: false,
      outside_claim: false,
    },
  ],
  calls: [
    {
      id: 'call-2',
      call_id: 'call-2',
      kind: 'call',
      start: MOMENT,
      end: MOMENT + 15_000,
      tool,
      command_class: null,
      program: null,
      matcher: null,
      held: 7,
      held_background: 3,
      ran: 15,
      hook_before_ms: 0,
      hook_after_ms: 0,
      work_item_id: null,
    },
  ],
  calls_outside_resolution: agent === ACTOR ? 1 : 0,
  seconds_by_state: { tool: 7 },
})

const backgroundOnly = {
  count: 1,
  group: 'download',
  held: 0,
  held_background: 1.343,
  holding_measured: 1,
  longest: [
    {
      agent_id: ACTOR,
      at: AT,
      call_id: 'download-1',
      held: 0,
      ran: 6,
      session_id: SESSION,
      state: null,
      work_item_id: null,
    },
  ],
  median: 0,
  p90: 0,
  person: null,
  ran: 6,
  subject: null,
}

/** Waits of one session on a task, as the server orders them: 23 minutes for an answer first. */
const work = (item: UsageGroupValue, state: string, held: number, person: object) => ({
  count: 1,
  group: `${item.id ?? ''}|${SESSION}`,
  held,
  held_background: 0,
  holding_measured: 1,
  longest: [
    {
      agent_id: ACTOR,
      at: AT,
      call_id: 'call-2',
      held,
      ran: null,
      session_id: SESSION,
      state,
      work_item_id: item.id,
    },
  ],
  median: held,
  p90: held,
  person: { answer: 0, message: 0, ...person },
  ran: null,
  subject: { executor: value(SESSION), work_item: item },
})
export const WORK_WAITS = [
  work(task(101, 'Bottle the river letters'), 'human.question', 1380, { answer: 1380 }),
  work(task(102, 'Wind the tower clock'), 'human.prompt', 25_920, { message: 25_920 }),
  work(task(103, 'Count the lanterns'), 'subagent', 30_000, {}),
]

/** More waits than a window holds, the longest first. */
export const MANY_WAITS = Array.from({ length: 9 }, (_, at) =>
  work(task(201 + at, `Stack the crates of row ${at + 1}`), 'human.question', 4000 - at * 60, {
    answer: 4000 - at * 60,
  }),
)

const byGroup = (by: string | null, works = WORK_WAITS) => (by === 'work' ? works : ranking(by))

const ranking = (by: string | null) => [
  {
    count: 3,
    group: by === 'state' ? 'tool' : 'shell',
    held: 10,
    held_background: 3,
    holding_measured: 2,
    longest: [
      {
        agent_id: ACTOR,
        at: AT,
        call_id: 'call-2',
        held: 7,
        ran: 15,
        session_id: SESSION,
        state: null,
        work_item_id: null,
      },
    ],
    median: 5,
    p90: 7,
    person: null,
    ran: 124.123456,
    subject: null,
  },
  ...(by === 'tool' ? [backgroundOnly] : []),
]

/** The waits, by work those of `works`. */
export async function serveWaits(page: Page, works = WORK_WAITS) {
  const requests: URLSearchParams[] = []
  const opens: string[] = []
  await asPersonsBrowser(page)
  await page.route('**/api/analytics/uses', (route) => {
    const body = route.request().postDataJSON() as { kind: string }
    opens.push(body.kind)
    return route.fulfill({ json: {} })
  })
  let release: (() => void) | undefined
  const regroup = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/analytics/waits?*', async (route) => {
    const query = new URL(route.request().url()).searchParams
    requests.push(query)
    const by = query.get('by')
    if (by === 'tool') await regroup
    return route.fulfill({
      json: {
        ...REPORT,
        waits: {
          ...RANGE,
          by,
          scope: query.get('scope') ?? 'all',
          coverage: { current: 1, total: 2 },
          seconds_by_state: TOTALS,
          groups: byGroup(by, works),
        },
      },
    })
  })
  await page.route('**/api/analytics/timeline?*', (route) => {
    const query = new URL(route.request().url()).searchParams
    requests.push(query)
    const from = new Date(query.get('from') ?? '').toISOString()
    const to = new Date(query.get('to') ?? '').toISOString()
    const holdsMoment = Date.parse(from) <= MOMENT && MOMENT < Date.parse(to)
    return route.fulfill({
      json: {
        ...REPORT,
        timeline: {
          scope: 'session',
          from,
          to,
          tracks: holdsMoment ? [track('worker-1', 'lookup'), track(ACTOR, 'read')] : [],
          coverage: holdsMoment
            ? { current: 2, total: 3, unavailable: { waiting: 1 } }
            : { current: 0, total: 3, unavailable: { waiting: 3 } },
          item_strips: [],
          items: {},
          client_limits: holdsMoment
            ? { codex: ['hook_durations', 'permission_waits', 'background_work'] }
            : {},
          seconds_by_state: holdsMoment ? { tool: 14 } : {},
          agent_seconds: holdsMoment ? 16 : 0,
          timeline_agent_seconds: holdsMoment ? 14 : 0,
          unread_agent_seconds: holdsMoment ? 120 : 0,
          more_tracks: { count: 0, seconds_by_state: {} },
          idle_folds: [],
        },
      },
    })
  })
  return { requests, opens, release: () => release?.() }
}

/** A valid set with no measured runs. Preserve each ID string exactly as the request sent it. */
export async function serveCardTimelines(page: Page) {
  const reads: string[] = []
  await page.route('**/api/analytics/timeline?*', (route) => {
    const query = new URL(route.request().url()).searchParams
    if (query.get('scope') !== 'items') return route.abort()
    reads.push(query.get('id') ?? '')
    return route.fulfill({
      json: {
        ...REPORT,
        timeline: {
          ...RANGE,
          scope: 'items',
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
      },
    })
  })
  return reads
}

export async function serveGoalTimeline(page: Page) {
  let unavailable = false
  const reads: string[] = []
  const goal = '00000000-0000-4000-8000-000000000401'
  const categories = ['container', 'ready', 'completed', 'cancelled']
  await page.route('**/api/analytics/timeline?*', (route) => {
    const query = new URL(route.request().url()).searchParams
    const ref = query.get('id')
    if (ref === 'MAIN-404')
      return route.fulfill({
        status: 404,
        json: { error: { code: 'not_found', message: 'Unknown work item' } },
      })
    if (ref !== workItemRef.reference || query.get('scope') !== 'goal')
      return route.fulfill({
        status: 400,
        json: {
          error: {
            code: 'invalid_request',
            message: 'the period holds more than 2400 steps of one day',
          },
        },
      })
    reads.push(query.toString())
    if (unavailable) {
      unavailable = false
      return route.fulfill({
        status: 503,
        json: { error: { code: 'unavailable', message: 'Retry later' } },
      })
    }
    return route.fulfill({
      json: {
        ...REPORT,
        timeline: {
          ...RANGE,
          scope: 'goal',
          tracks: [],
          coverage: { current: 0, total: 0, unavailable: {} },
          item_strips: [
            {
              work_item_id: goal,
              parent_id: null,
              states: categories.map((category, index) => ({
                category,
                start_at: new Date(MOMENT + index * 3_600_000).toISOString(),
                end_at: new Date(MOMENT + (index + 1) * 3_600_000).toISOString(),
                unknown_reason: null,
              })),
              holders: [],
              questions: [],
              held_idle: [],
            },
          ],
          items: {
            [goal]: { reference: workItemRef.reference, title: 'Paper mill', own: true },
          },
          client_limits: {},
          seconds_by_state: {},
          agent_seconds: 0,
          timeline_agent_seconds: 0,
          unread_agent_seconds: 0,
          more_tracks: { count: 0, seconds_by_state: {} },
          idle_folds: [],
        },
      },
    })
  })
  return {
    reads,
    failNext: () => {
      unavailable = true
    },
  }
}

export async function serveProjectWaits(page: Page) {
  let failed = false
  await page.route('**/api/analytics/waits?*', (route) => {
    const query = new URL(route.request().url()).searchParams
    const by = query.get('by')
    const project = query.get('project')
    if (project === 'second' && !failed) {
      failed = true
      return route.fulfill({ status: 503, json: {} })
    }
    const measured = project === 'first'
    const total = measured || !project ? 1 : 0
    return route.fulfill({
      json: {
        ...REPORT,
        waits: {
          from: new Date(query.get('from') ?? '').toISOString(),
          to: new Date(query.get('to') ?? '').toISOString(),
          scope: 'all',
          by,
          coverage: { current: measured ? 1 : 0, total },
          seconds_by_state: measured ? TOTALS : {},
          groups: measured && by !== 'hook' ? byGroup(by) : [],
        },
      },
    })
  })
}

const period = new URLSearchParams(RANGE).toString()
const outside = new URLSearchParams({
  from: '2026-11-09T00:00:00.000Z',
  to: '2026-11-10T00:00:00.000Z',
})

/** Exercise the same successful replies as the UI, including time outside the call. */
export const routes: DrivenRoutes[] = [
  {
    name: 'a set of cards with no measured runs',
    install: serveCardTimelines,
    reads: [`/api/analytics/timeline?scope=items&id=MAIN-100,MAIN-101&${period}`],
  },
  {
    name: 'goal with changes of state',
    install: serveGoalTimeline,
    reads: [`/api/analytics/timeline?scope=goal&id=${workItemRef.reference}&${period}`],
  },
  {
    name: 'measured work, an empty grouping and a period without a measurement',
    install: serveProjectWaits,
    reads: [
      `/api/analytics/waits?by=state&project=first&${period}`,
      `/api/analytics/waits?by=hook&project=first&${period}`,
      `/api/analytics/waits?by=state&${outside}`,
    ],
  },
  {
    name: 'waits regrouped by tool and the call on its session timeline',
    install: async (page) => {
      const table = await serveWaits(page)
      table.release()
    },
    reads: [
      `/api/analytics/waits?by=work&${period}`,
      `/api/analytics/waits?by=state&${period}`,
      `/api/analytics/waits?by=tool&${period}`,
      `/api/analytics/timeline?scope=session&id=${SESSION}&${period}`,
      `/api/analytics/timeline?scope=session&id=${SESSION}&${outside}`,
    ],
  },
]
