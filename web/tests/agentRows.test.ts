import { expect, test } from 'vitest'

import { agentIdStart } from '@/widgets/work-item-inspector/utils/agentFacts.ts'
import { agentRowGroups } from '@/widgets/work-item-inspector/utils/agentUsage.ts'

import type { WorkItemAgent } from '@/shared/api/planningModel.ts'
import type { UsageAgent } from '@/shared/api/planningUsageApi.ts'
import { conversationLabels } from '@/shared/lib/actor.ts'

const SESSION = '019a2b3c-4d5e-7f00-8a9b-0c1d2e3f4a5b'

test("an agent's id keeps its own start, which no session's rule sets", () => {
  expect(agentIdStart('a5312a12985a391c2')).toBe('a5312a12')
})

test('named agents and usage-only rows stand once each under their own session', () => {
  const second = `${SESSION.slice(0, -1)}c`
  const first = { session_id: SESSION, agent_id: 'agent00000001' }
  const next = { session_id: second, agent_id: 'agent00000002' }
  const groups = agentRowGroups(
    [first as WorkItemAgent],
    [first as UsageAgent, next as UsageAgent, { session_id: second, agent_id: null } as UsageAgent],
  )
  expect(groups.map((group) => group.session)).toEqual([SESSION, second])
  expect(groups.map((group) => group.rows.map((row) => row.childId))).toEqual([
    ['agent00000001'],
    ['agent00000002', ''],
  ])
})

test('an id two sessions share keeps a row and its exact target under each', () => {
  const prefix = 'a'.repeat(4096)
  const ids = [`${prefix}1`, `${prefix}2`, `${prefix}1`]
  const runs = ids.map((agent_id, i) => ({ agent_id, session_id: String(i) }) as UsageAgent)
  const rows = agentRowGroups([], runs).flatMap((group) => group.rows)
  expect(rows.map((row) => row.childId)).toEqual(ids)
  expect(new Set(rows.map((row) => row.key)).size).toBe(ids.length)
})

// The live queue and a report tell conversations of one folder apart by these labels.
test('equal endings and literal abbreviations cannot alias another conversation', () => {
  const ids = [
    'prefix-one-same-end1',
    'prefix-two-same-end1',
    'a-session-that-ends-otherwise',
    'prefix…end1',
    'ordinary',
  ]
  const label = conversationLabels([...ids, 'ordinary'])
  const labels = ids.map((id) => label(id))
  expect(new Set(labels).size).toBe(ids.length)
  // The tail tells ids apart; where tails repeat and so does the head, the whole id stands.
  expect(labels).toEqual([ids[0], ids[1], 'therwise', 'fix…end1', 'ordinary'])
})
