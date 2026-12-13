import { expect, it } from 'vitest'

import type { UsageTokens } from '@/shared/api/planningUsageApi.ts'

import { agentsUsageExample } from './fixtures/agentsUsageExample.ts'

type Spend = { estimated_api_cost_usd: number | null; tokens: UsageTokens; unpriced_tokens: number }

function expectSpendOf(whole: Spend, parts: readonly Spend[]) {
  for (const kind of Object.keys(whole.tokens) as (keyof UsageTokens)[]) {
    const counts = parts.flatMap((part) => part.tokens[kind] ?? [])
    expect(whole.tokens[kind], kind).toBe(counts.length ? counts.reduce((a, b) => a + b) : null)
  }
  const prices = parts.flatMap((part) => part.estimated_api_cost_usd ?? [])
  if (prices.length) {
    expect(whole.estimated_api_cost_usd).toBeCloseTo(
      prices.reduce((a, b) => a + b),
      9,
    )
  } else {
    expect(whole.estimated_api_cost_usd).toBeNull()
  }
  expect(whole.unpriced_tokens).toBe(parts.reduce((sum, part) => sum + part.unpriced_tokens, 0))
}

it('reconciles item and session spending before display rounding', () => {
  const { item, sessions } = agentsUsageExample({ twoSessions: true })
  expect(item.sessions).toBe(2)
  expect(sessions).toHaveLength(2)
  const [first, second] = sessions
  const [firstTask, firstLoose] = first.by_item
  const [secondTask, secondLoose] = second.by_item
  expect(item.agents).toHaveLength(3)
  expect(first.by_item).toHaveLength(2)
  expect(second.by_item).toHaveLength(2)
  expect(firstTask.work_item_id).toBe(item.work_item_id)
  expect(secondTask.work_item_id).toBe(item.work_item_id)
  expect(firstLoose.work_item_id).toBeNull()
  expect(secondLoose.work_item_id).toBeNull()
  expectSpendOf(item, [firstTask, secondTask])
  expectSpendOf(item.by_item[0], [item])
  for (const session of sessions) {
    const task = session.by_item[0]
    const itemAgents = item.agents.filter((agent) => agent.session_id === session.session_id)
    expectSpendOf(task, itemAgents)
    expectSpendOf(session, session.by_item)
    expectSpendOf(session, session.agents)
    expectSpendOf(session, session.models)
    expect(task.agent_seconds).toBe(itemAgents.reduce((sum, agent) => sum + agent.seconds, 0))
    expect(session.agent_seconds).toBe(
      session.agents.reduce((sum, agent) => sum + agent.seconds, 0),
    )
    expect(session.agent_seconds).toBe(
      session.by_item.reduce((sum, line) => sum + line.agent_seconds, 0),
    )
  }
  expectSpendOf(item, item.models)
  expect(item.agent_seconds).toBe(firstTask.agent_seconds + secondTask.agent_seconds)

  // On the item, the first two agents overlap for 8080 seconds. The other session's 45
  // seconds on the item are entirely inside that window of work. The first session's
  // untied work overlaps the named agent's first 21920 seconds on the item.
  expect(firstTask.elapsed_seconds).toBe(40_480 - 8080)
  expect(secondTask.elapsed_seconds).toBe(45)
  expect(item.elapsed_seconds).toBe(firstTask.elapsed_seconds)
  expect(first.elapsed_seconds).toBe(
    firstTask.elapsed_seconds + firstLoose.elapsed_seconds - 21_920,
  )
  expect(second.elapsed_seconds).toBe(secondTask.elapsed_seconds + secondLoose.elapsed_seconds)

  expect(secondTask.tokens.output).toBeNull()
  expect(secondTask.estimated_api_cost_usd).toBeNull()
  expect(second.tokens.output).toBe(0)
  expect(second.estimated_api_cost_usd).toBeCloseTo(2.15, 9)
  expect(second.unpriced_tokens).toBe(42)
})
