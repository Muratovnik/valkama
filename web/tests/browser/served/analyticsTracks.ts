/** A conversation's timeline with more tracks than a window holds: one agent with its subagents. */
import type { Page } from '@playwright/test'

import type { DrivenRoutes } from '../servedRoutes.ts'

export const SESSION = '77777777-7777-4777-8777-777777777777'
const START = Date.parse('2026-11-11T09:00:00.000Z')
const MINUTE = 60_000

/** How many tracks the conversation holds: the most an answer carries. */
export const TRACKS = 50

/** A track that thinks, runs a tool and thinks again, a minute after the track before it. */
const track = (at: number) => ({
  id: `agent-${at}`,
  session_id: SESSION,
  client: 'claude',
  agent_id: at === 0 ? null : `agent-${at}`,
  agent_label: at === 0 ? null : `Count the lamps of pier ${at}`,
  parent_id: at === 0 ? null : 'agent-0',
  segments: ['model', 'tool', 'model'].map((state, index) => ({
    start: START + (at + index * 20) * MINUTE,
    end: START + (at + (index + 1) * 20) * MINUTE,
    seconds: 1200,
    state,
    work_item_id: null,
    provisional: false,
    outside_claim: false,
  })),
  calls: [],
  calls_outside_resolution: 0,
  seconds_by_state: { model: 2400, tool: 1200 },
})

export async function serveManyTracks(page: Page) {
  await page.route('**/api/analytics/timeline?*', (route) => {
    const query = new URL(route.request().url()).searchParams
    return route.fulfill({
      json: {
        interface_version: 'valkama-analytics-api',
        timeline: {
          scope: 'session',
          from: new Date(query.get('from') ?? '').toISOString(),
          to: new Date(query.get('to') ?? '').toISOString(),
          tracks: Array.from({ length: TRACKS }, (_, at) => track(at)),
          coverage: { current: TRACKS, total: TRACKS, unavailable: {} },
          item_strips: [],
          items: {},
          client_limits: {},
          seconds_by_state: { model: 2400 * TRACKS, tool: 1200 * TRACKS },
          agent_seconds: 3600 * TRACKS,
          timeline_agent_seconds: 3600 * TRACKS,
          unread_agent_seconds: 0,
          more_tracks: { count: 0, seconds_by_state: {} },
          idle_folds: [],
        },
      },
    })
  })
}

const day = new URLSearchParams({
  from: '2026-11-11T00:00:00.000Z',
  to: '2026-11-12T00:00:00.000Z',
})

export const routes: DrivenRoutes[] = [
  {
    name: 'a conversation of many tracks',
    install: serveManyTracks,
    reads: [`/api/analytics/timeline?scope=session&id=${SESSION}&${day}`],
  },
]
