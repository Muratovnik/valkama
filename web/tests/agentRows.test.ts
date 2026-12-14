import { expect, test } from 'vitest'

import { agentIdStart } from '@/widgets/work-item-inspector/utils/agentFacts.ts'
import {
  agentRowGroups,
  cardSessionLabels,
} from '@/widgets/work-item-inspector/utils/agentUsage.ts'

import type { WorkItem, WorkItemAgent } from '@/shared/api/planningModel.ts'
import type { UsageAgent } from '@/shared/api/planningUsageApi.ts'

import { richUsage } from './fixtures/usage.ts'
import { workItemFixture } from './fixtures/workItem.ts'

const SESSION = '019a2b3c-4d5e-7f00-8a9b-0c1d2e3f4a5b'
const actor = (session: string) => `claude (session ${session})`

test('one card distinguishes holders, subscribers and agents even on different tabs', () => {
  const ids = 'bcdef'.split('').map((end) => `${SESSION.slice(0, -1)}${end}`)
  const record = workItemFixture('Review', 1)
  const item: WorkItem = {
    ...record,
    claim_ref: actor(SESSION),
    checklist: [
      {
        id: '00000000-0000-4000-8000-000000000022',
        text: 'Read',
        claimed_by: '',
        done: true,
        by_previous_holder: false,
        done_by: actor(ids[1]),
      },
    ],
    subscribers: [
      {
        label: actor(ids[2]),
        session: ids[2],
        client: 'claude',
        agent: '',
        since: record.created_at,
      },
    ],
    agents: [
      {
        session_id: ids[3],
        agent_id: 'backfill',
        agent_type: 'reader',
        label: 'Review',
        steps: [],
        started_at: record.created_at,
        last_activity_at: record.created_at,
        ended_at: null,
        link: 'exact',
        coordinator_items: null,
      },
    ],
  }
  const spent = [{ ...richUsage().agents[0], session_id: ids[4] }]
  const label = cardSessionLabels(item, spent)
  expect(ids.map((id) => label(id))).toEqual(ids.map((id) => `019a2b3c…${id.slice(-4)}`))
  expect(agentRowGroups(item.agents ?? [], [], label)[0]?.shortSession).toBe('019a2b3c…4a5e')
  expect(label('unrelated-session')).toBe('unrelated-ses')
  expect(
    cardSessionLabels({ ...item, checklist: [], subscribers: [], agents: [] }, [])(SESSION),
  ).toBe('019a2b3c-4d5e')
})

// Printed to 8 characters, two sessions started within a minute read as one: every surface
// prints a session's first two groups.
test('a parent only the usage reads name prints its session as every surface does', () => {
  const run = { session_id: SESSION, agent_id: 'a5312a12985a391c2' } as UsageAgent
  const [group] = agentRowGroups([], [run])
  expect(group?.shortSession).toBe('019a2b3c-4d5e')
})

test("an agent's id keeps its own start, which no session's rule sets", () => {
  expect(agentIdStart('a5312a12985a391c2')).toBe('a5312a12')
})

test('named agents and usage-only rows share one set of distinct labels', () => {
  const second = `${SESSION.slice(0, -1)}c`
  const first = { session_id: SESSION, agent_id: 'agent00000001' }
  const next = { session_id: second, agent_id: 'agent00000002' }
  const groups = agentRowGroups(
    [first as WorkItemAgent],
    [first as UsageAgent, next as UsageAgent, { session_id: second, agent_id: null } as UsageAgent],
  )
  expect(groups.map((group) => group.session)).toEqual([SESSION, second])
  expect(groups.map((group) => group.shortSession)).toEqual(['019a2b3c…4a5b', '019a2b3c…4a5c'])
  expect(groups.flatMap((group) => group.rows.map((row) => row.shortId))).toEqual([
    'agent…0001',
    'agent…0002',
    '',
  ])
})

test('equal endings and literal abbreviations cannot alias another session', () => {
  const sessions = [
    'shared-prefix-a-same',
    'shared-prefix-b-same',
    'shared-prefix-c-last',
    'shared-p…last',
    'ordinary',
  ]
  const runs = sessions.map((session_id) => ({ session_id, agent_id: null }) as UsageAgent)
  const labels = agentRowGroups([], runs).map((group) => group.shortSession)
  expect(labels).toHaveLength(sessions.length)
  expect(new Set(labels).size).toBe(sessions.length)
  expect(labels.slice(-2)).toEqual(['shared-p…last', 'ordinary'])
})

test('a repeated long id has one compact label across sessions and keeps its exact target', () => {
  const prefix = 'a'.repeat(4096)
  const ids = [`${prefix}1`, `${prefix}2`, `${prefix}1`]
  const runs = ids.map((agent_id, i) => ({ agent_id, session_id: String(i) }) as UsageAgent)
  const rows = agentRowGroups([], runs).flatMap((group) => group.rows)
  expect(rows.map((row) => row.shortId)).toEqual(['aaaaa…aaa1', 'aaaaa…aaa2', 'aaaaa…aaa1'])
  expect(rows.map((row) => row.childId)).toEqual(ids)
})
