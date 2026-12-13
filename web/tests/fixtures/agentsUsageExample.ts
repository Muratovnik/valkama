/** A reconciled item and its session detail for the Agents tab and its arithmetic checks. */
import type { ItemUsage, UsageLine, UsageTokens } from '@/shared/api/planningUsageApi.ts'

import { NO_TOKENS, NOTHING_LEFT_OUT, richUsage, sessionUsage, SPENT, usageLine } from './usage.ts'

/** These tokens cut in the given shares of each kind, the last part taking what is left. */
function splitTokens(tokens: UsageTokens, shares: readonly number[]): UsageTokens[] {
  const parts = shares.map(() => ({ ...NO_TOKENS }))
  for (const kind of Object.keys(tokens) as (keyof UsageTokens)[]) {
    const whole = tokens[kind]
    if (whole === null) continue
    let left = whole
    for (const [index, share] of shares.entries()) {
      const count = index === shares.length - 1 ? left : Math.round(whole * share)
      parts[index][kind] = count
      left -= count
    }
  }
  return parts
}

type Spend = Pick<UsageLine, 'tokens' | 'estimated_api_cost_usd' | 'unpriced_tokens'>
type AgentSpend = ItemUsage['agents'][number]

function sumSpend(...parts: readonly Spend[]): Spend {
  const tokens = { ...NO_TOKENS }
  for (const kind of Object.keys(tokens) as (keyof UsageTokens)[]) {
    for (const part of parts) {
      const count = part.tokens[kind]
      if (count !== null) tokens[kind] = (tokens[kind] ?? 0) + count
    }
  }
  const costs = parts.flatMap((part) => part.estimated_api_cost_usd ?? [])
  return {
    tokens,
    estimated_api_cost_usd: costs.length
      ? Number(costs.reduce((sum, cost) => sum + cost, 0).toFixed(6))
      : null,
    unpriced_tokens: parts.reduce((sum, part) => sum + part.unpriced_tokens, 0),
  }
}

const SECOND_SESSION = '8a546cc1-1000-4000-8000-000000000022'
const at = (seconds: number) => new Date(Date.UTC(2026, 7, 13, 8, 0, seconds)).toISOString()
const forModel = (model: string, agent: AgentSpend) => ({
  ...sumSpend(agent),
  model,
  seconds: agent.seconds,
})

/** Usage of the same item and sessions as shown together on the Agents tab. */
export function agentsUsageExample({
  twoSessions = false,
  tokens = SPENT,
}: { tokens?: UsageTokens; twoSessions?: boolean } = {}) {
  // The subagent works on the item through namedEnd. The main agent starts on the item
  // during that run, just after finishing unrelated work that began before the subagent.
  const namedEnd = 30_000
  const mainStart = 21_920
  const mainEnd = 32_400
  const looseStart = mainStart - 151_007
  const [namedTokens, mainTokens] = splitTokens(tokens, [0.8, 0.2])
  const [named, main] = richUsage().agents
  const itemAgents = [
    { ...named, seconds: namedEnd, tokens: namedTokens, estimated_api_cost_usd: 180.004 },
    { ...main, seconds: mainEnd - mainStart, tokens: mainTokens, estimated_api_cost_usd: 60.664 },
  ]
  const firstItem = usageLine({
    ...sumSpend(...itemAgents),
    elapsed_seconds: mainEnd,
    agent_seconds: namedEnd + mainEnd - mainStart,
  })
  const loose = usageLine({
    work_item_id: null,
    reference: null,
    title: null,
    elapsed_seconds: mainStart - looseStart,
    agent_seconds: mainStart - looseStart,
    tokens: { ...NO_TOKENS, input: 24_000_000, cached_read: 410_000_000, output: 12_000_000 },
    estimated_api_cost_usd: 1634.494,
  })
  const mainWhole = {
    ...main,
    ...sumSpend(itemAgents[1], loose),
    seconds: mainEnd - looseStart,
  }
  const first = sessionUsage({
    ...sumSpend(firstItem, loose),
    elapsed_seconds: mainEnd - looseStart,
    agent_seconds: firstItem.agent_seconds + loose.agent_seconds,
    agents: [mainWhole, itemAgents[0]],
    models: [forModel('claude-example-2', mainWhole), forModel('claude-example-1', itemAgents[0])],
    signals: [
      { signal: 'next_write', seconds: firstItem.agent_seconds + loose.agent_seconds, share: 1 },
    ],
    quality: 'estimated',
    estimated_seconds: firstItem.agent_seconds + loose.agent_seconds,
    first_at: at(looseStart),
    last_at: at(mainEnd),
    by_item: [firstItem, loose],
  })
  const run = first.runs[0]
  first.runs = [
    { ...run, first_at: first.first_at, last_at: first.last_at, read_at: first.last_at },
    {
      ...run,
      agent_id: named.agent_id,
      first_at: at(0),
      last_at: at(namedEnd),
      read_at: first.last_at,
      excluded: NOTHING_LEFT_OUT,
    },
  ]

  // The other session's 45 seconds on the item fall inside the first session's item span.
  // Its known zero and partial cost come from two requests outside the item.
  const secondAgent = {
    ...main,
    session_id: SECOND_SESSION,
    seconds: 45,
    tokens: NO_TOKENS,
    estimated_api_cost_usd: null,
  }
  const priced = {
    ...sumSpend(),
    tokens: { ...NO_TOKENS, output: 0 },
    estimated_api_cost_usd: 2.15,
  }
  const unpriced = { ...sumSpend(), tokens: { ...NO_TOKENS, cached_read: 42 }, unpriced_tokens: 42 }
  const secondLoose = {
    ...loose,
    ...sumSpend(priced, unpriced),
    elapsed_seconds: 30,
    agent_seconds: 30,
  }
  const second = sessionUsage({
    ...sumSpend(secondAgent, secondLoose),
    session_id: SECOND_SESSION,
    elapsed_seconds: 75,
    agent_seconds: 75,
    unpriced_models: ['unknown-price'],
    agents: [{ ...secondAgent, ...sumSpend(secondAgent, secondLoose), seconds: 75 }],
    models: [
      { ...priced, model: 'claude-example-2', seconds: 60 },
      { ...unpriced, model: 'unknown-price', seconds: 15 },
    ],
    signals: [{ signal: 'next_write', seconds: 75, share: 1 }],
    quality: 'observed',
    estimated_seconds: 0,
    first_at: at(60),
    last_at: at(135),
    excluded: NOTHING_LEFT_OUT,
    runs: [
      { ...run, first_at: at(60), last_at: at(135), read_at: at(135), excluded: NOTHING_LEFT_OUT },
    ],
    by_item: [usageLine({ elapsed_seconds: 45, agent_seconds: 45 }), secondLoose],
  })

  const agentSeconds = firstItem.agent_seconds + (twoSessions ? secondAgent.seconds : 0)
  const item = richUsage({
    ...sumSpend(firstItem),
    sessions: twoSessions ? 2 : 1,
    elapsed_seconds: firstItem.elapsed_seconds,
    agent_seconds: agentSeconds,
    agents: twoSessions ? [...itemAgents, secondAgent] : itemAgents,
    models: [
      forModel('claude-example-1', itemAgents[0]),
      forModel('claude-example-2', { ...itemAgents[1], seconds: agentSeconds - namedEnd }),
    ],
    signals: [{ signal: 'next_write', seconds: agentSeconds, share: 1 }],
    quality: twoSessions ? 'mixed' : 'estimated',
    estimated_seconds: firstItem.agent_seconds,
    by_item: [{ ...firstItem, agent_seconds: agentSeconds }],
  })
  return { item, sessions: twoSessions ? [first, second] : [first] }
}
