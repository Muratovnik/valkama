/**
 * What the usage reads answer. Every number here is made up; the rich item keeps the shape
 * real items have, where cached reads dwarf everything else.
 */
import type {
  ItemUsage,
  SessionUsage,
  UsageLine,
  UsageTokens,
} from '@/shared/api/planningUsageApi.ts'

const WORK_ITEM_ID = '00000000-0000-4000-8000-000000000012'
export const PARENT_SESSION = '6f1c2a8e-0000-4000-8000-000000000001'

const COST_BASIS =
  'An estimate at public API list prices for each request. A subscription pays differently, so this is not a bill.'

export const NO_TOKENS: UsageTokens = {
  input: null,
  cached_read: null,
  cache_write_5m: null,
  cache_write_1h: null,
  output: null,
  reasoning: null,
}

export const SPENT: UsageTokens = {
  input: 5_000_000,
  cached_read: 392_000_000,
  cache_write_5m: 11_000_000,
  cache_write_1h: 400_000,
  output: 1_900_000,
  reasoning: 600_000,
}

function usageLine(overrides: Partial<UsageLine> = {}): UsageLine {
  return {
    work_item_id: WORK_ITEM_ID,
    reference: 'MAIN-12',
    title: 'An item',
    elapsed_seconds: 0,
    agent_seconds: 0,
    tokens: NO_TOKENS,
    estimated_api_cost_usd: null,
    unpriced_tokens: 0,
    ...overrides,
  }
}

/** What the read says of an item nobody's work reached. */
export function noUsage(overrides: Partial<ItemUsage> = {}): ItemUsage {
  return {
    work_item_id: WORK_ITEM_ID,
    reference: 'MAIN-12',
    title: 'An item',
    scope: 'item',
    sessions: 0,
    elapsed_seconds: 0,
    agent_seconds: 0,
    tokens: NO_TOKENS,
    estimated_api_cost_usd: null,
    unpriced_tokens: 0,
    cost_basis: COST_BASIS,
    unpriced_models: [],
    agents: [],
    models: [],
    signals: [],
    quality: null,
    estimated_seconds: 0,
    account_stretches: [],
    accounts: [],
    roles: [],
    by_item: [usageLine()],
    quota: { weeks: [], unknown_share: null },
    context: null,
    ...overrides,
  }
}

/** One agent and the session's own run, one model of them called on the side: one session. */
export function richUsage(overrides: Partial<ItemUsage> = {}): ItemUsage {
  return noUsage({
    sessions: 1,
    elapsed_seconds: 27_520,
    agent_seconds: 40_480,
    tokens: SPENT,
    estimated_api_cost_usd: 240.67,
    agents: [
      {
        session_id: PARENT_SESSION,
        agent_id: 'agent00000000000',
        seconds: 30_000,
        tokens: { ...SPENT, cached_read: 300_000_000 },
        estimated_api_cost_usd: 180,
        unpriced_tokens: 0,
      },
      {
        session_id: PARENT_SESSION,
        agent_id: null,
        seconds: 10_480,
        tokens: { ...NO_TOKENS, input: 1000, output: 500 },
        estimated_api_cost_usd: 60.67,
        unpriced_tokens: 0,
      },
    ],
    models: [
      {
        model: 'claude-example-1',
        seconds: 40_480,
        tokens: SPENT,
        estimated_api_cost_usd: 174.35,
        unpriced_tokens: 0,
      },
      {
        model: 'claude-example-2',
        seconds: 0,
        tokens: { ...NO_TOKENS, input: 1000, output: 500 },
        estimated_api_cost_usd: 66.32,
        unpriced_tokens: 0,
      },
    ],
    signals: [{ signal: 'next_write', seconds: 40_480, share: 1 }],
    quality: 'estimated',
    estimated_seconds: 40_480,
    by_item: [usageLine({ elapsed_seconds: 27_520, agent_seconds: 40_480, tokens: SPENT })],
    ...overrides,
  })
}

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
}: { twoSessions?: boolean; tokens?: UsageTokens } = {}) {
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

const account = (id: string | null) => ({ id, unknown: id === null })

export const ORG_A = '3fa1b2c4-0000-4000-8000-00000000000a'
const ORG_B = '9c0d77e1-0000-4000-8000-00000000000b'

/**
 * The rich item's work said by who spent it and under which organization: a subagent of one
 * class and the session itself at high effort, an adviser on the side, and the work under one
 * organization, then another, then one nobody recorded, then the first again. Every part adds up
 * to the rich item's totals.
 */
export function whoUsage(overrides: Partial<ItemUsage> = {}): ItemUsage {
  const stretchTokens = splitTokens(SPENT, [0.45, 0.35, 0.05, 0.15])
  const stretches: [string | null, string, number, number][] = [
    [ORG_A, '2026-08-13T08:00:00Z', 18_000, 110],
    [ORG_B, '2026-08-13T13:10:00Z', 14_000, 90.67],
    [null, '2026-08-13T17:05:00Z', 2000, 10],
    [ORG_A, '2026-08-13T18:00:00Z', 6480, 30],
  ]
  const accountTokens = splitTokens(SPENT, [0.6, 0.35, 0.05])
  const roleTokens = splitTokens(SPENT, [0.75, 0.2, 0.05])
  const none = { id: null, unknown: false }
  return richUsage({
    account_stretches: stretches.map(([id, at, seconds, cost], index) => ({
      account: account(id),
      started_at: at,
      ended_at: at,
      seconds,
      tokens: stretchTokens[index],
      estimated_api_cost_usd: cost,
      unpriced_tokens: 0,
    })),
    accounts: [
      [ORG_A, 24_480, 0.6047, 140],
      [ORG_B, 14_000, 0.3458, 90.67],
      [null, 2000, 0.0494, 10],
    ].map(([id, seconds, share, cost], index) => ({
      account: account(id as string | null),
      share: share as number,
      seconds: seconds as number,
      tokens: accountTokens[index],
      estimated_api_cost_usd: cost as number,
      unpriced_tokens: 0,
    })),
    roles: [
      {
        role: 'subagent',
        launch_class: { id: 'build', unknown: false },
        effort: { id: 'high', unknown: false },
        seconds: 30_000,
        tokens: roleTokens[0],
        estimated_api_cost_usd: 180,
        unpriced_tokens: 0,
      },
      {
        role: 'main',
        launch_class: none,
        effort: { id: null, unknown: true },
        seconds: 10_480,
        tokens: roleTokens[1],
        estimated_api_cost_usd: 54.67,
        unpriced_tokens: 0,
      },
      {
        role: 'advisor',
        launch_class: none,
        effort: { id: null, unknown: true },
        seconds: 0,
        tokens: roleTokens[2],
        estimated_api_cost_usd: 6,
        unpriced_tokens: 0,
      },
    ],
    ...overrides,
  })
}

/** A session that worked on the item and on what names no item. */
export function sessionUsage(overrides: Partial<SessionUsage> = {}): SessionUsage {
  const usage = richUsage()
  return {
    elapsed_seconds: 344_733,
    agent_seconds: 864_114,
    tokens: SPENT,
    estimated_api_cost_usd: 4888.76,
    unpriced_tokens: 0,
    cost_basis: usage.cost_basis,
    unpriced_models: [],
    agents: usage.agents,
    models: usage.models,
    signals: usage.signals,
    quality: 'mixed',
    estimated_seconds: 100,
    session_id: PARENT_SESSION,
    first_at: '2026-08-13T08:00:00Z',
    last_at: '2026-08-13T18:00:00Z',
    excluded: { human: 10, subagent: 20, parent: 25, background: 27, external: 30, gap: 40 },
    runs: [
      {
        agent_id: null,
        client: 'claude',
        status: 'reading',
        first_at: '2026-08-13T08:00:00Z',
        last_at: '2026-08-13T18:00:00Z',
        read_at: '2026-08-13T18:00:00Z',
        excluded: { human: 10, subagent: 20, parent: 25, background: 27, external: 30, gap: 40 },
      },
    ],
    by_item: [
      usageLine({ elapsed_seconds: 27_520, agent_seconds: 40_480, tokens: SPENT }),
      usageLine({
        work_item_id: null,
        reference: null,
        title: null,
        elapsed_seconds: 151_007,
        agent_seconds: 288_983,
        tokens: SPENT,
        estimated_api_cost_usd: 1634.49,
      }),
    ],
    context: null,
    ...overrides,
  }
}

type Context = NonNullable<ItemUsage['context']>
type ContextLine = Context['sources'][number]

/** The figures a context line has beside its tokens and cost, with nothing estimated. */
function contextMeasures(tokens: UsageTokens, cost: number | null): Context['total'] {
  return {
    tokens,
    estimated_api_cost_usd: cost,
    unpriced_tokens: 0,
    calls: 1,
    appended_tokens: 0,
    estimated_tokens: 0,
    attribution: 'measured',
  }
}

const contextLine = (tokens: UsageTokens, cost: number | null, provisional = false) => ({
  ...contextMeasures(tokens, cost),
  provisional,
})

/**
 * What the rich item's context went to, as the read says it: five sources, the rest and what no
 * record explains, in these shares of its tokens and these costs, which add up to the item's,
 * $240.67. `subjects` renames the first sources; `running` marks sources a turn still running
 * holds tokens of, by subject; `unread`, the share of the work still to be read again, moves
 * that much of every source into «Not attributed».
 */
const CONTEXT_SHARES: readonly [ContextLine['class'], string | null, number, number][] = [
  ['tool', 'Bash', 0.31, 69.82],
  ['tool', 'Read', 0.14, 31.28],
  ['skill', 'plugin:docs-assistant:changelog-review', 0.09, 19.25],
  ['tool', 'mcp:valkama/get_work_item', 0.07, 16.84],
  ['output', 'response', 0.06, 33.69],
]
const REST: [number, number] = [0.3, 62.57]

export function contextUsage(
  options: { running?: readonly string[]; subjects?: readonly string[]; unread?: number } = {},
): Context {
  const unread = options.unread ?? 0
  const read = 1 - unread
  const shares = [
    ...CONTEXT_SHARES.map((line) => [line[2] * read, line[3] * read]),
    [REST[0] * read, REST[1] * read],
  ]
  const attributed = shares.reduce((sum, [share]) => sum + share, 0)
  const spent = shares.reduce((sum, [, cost]) => sum + cost, 0)
  const parts = splitTokens(SPENT, [...shares.map(([share]) => share), 1 - attributed])
  const unattributed = contextLine(
    parts.at(-1) ?? NO_TOKENS,
    Math.round((240.67 - spent) * 100) / 100,
  )
  const running = new Set(options.running ?? [])
  return {
    limit: 5,
    attribution_basis: 'A request splits by its sources.',
    total: contextMeasures(SPENT, 240.67),
    provisional: running.size > 0,
    classes: [],
    sources: CONTEXT_SHARES.map(([klass, written], index) => {
      const subject = options.subjects?.[index] ?? written
      return {
        class: klass,
        subject,
        ...contextLine(parts[index], shares[index][1], running.has(subject ?? '')),
      }
    }),
    rest: { count: 12, ...contextLine(parts[CONTEXT_SHARES.length], shares[5][1]) },
    unattributed: [
      {
        reason: unread > 0 ? 'not_reread' : 'no_records',
        ...unattributed,
        provisional: running.has('unattributed'),
      },
    ],
  }
}

/** What a session with no run read left out of work: nothing, in every class. */
export const NOTHING_LEFT_OUT: SessionUsage['excluded'] = {
  human: 0,
  subagent: 0,
  parent: 0,
  background: 0,
  external: 0,
  gap: 0,
}

/** What the read says of a session it has not read yet: empty rather than unknown. */
export function noSessionUsage(): SessionUsage {
  return sessionUsage({
    excluded: NOTHING_LEFT_OUT,
    elapsed_seconds: 0,
    agent_seconds: 0,
    tokens: NO_TOKENS,
    estimated_api_cost_usd: null,
    agents: [],
    models: [],
    signals: [],
    quality: null,
    estimated_seconds: 0,
    first_at: null,
    last_at: null,
    runs: [],
    by_item: [],
  })
}

export const usageAnswer = (usage: ItemUsage | SessionUsage) => ({
  interface_version: 'valkama-planning-api',
  usage,
})
