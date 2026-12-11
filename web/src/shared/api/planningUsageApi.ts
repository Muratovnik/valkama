/**
 * How much work an item or a session took: time, tokens and what they would cost.
 *
 * The card's record carries none of this, so it is a read of its own. It answers
 * under `/api/planning/`, as the chain does, and for the primary store alone: that
 * prefix takes no data scope and refuses one that is named, so a caller asks it
 * nothing for an item of an attached store. Strict like every planning contract:
 * a field nobody declared is refused rather than drawn.
 */

import { boundedText, parseContract, positiveInt, strictObject, z } from '@/shared/api/contract.ts'
import { mcpCountsSchema } from '@/shared/api/mcpActivityModel.ts'
import { TITLE, WORK_ITEM_REFERENCE } from '@/shared/api/planningModel.ts'
import { enumField, invalid, ISO, UUID } from '@/shared/api/platformApiGuards.ts'
import { readJsonResponse } from '@/shared/api/readJsonResponse.ts'

const SCOPES = ['item', 'chain', 'tree'] as const
export type UsageScope = (typeof SCOPES)[number]

const RUN_TEXT = /^[^\u{0}]{1,200}$/u
/** A seat: `week:` and its week's reset to the ten minutes. */
const SEAT = /^week:\d{4}-\d{2}-\d{2}T\d{2}:\d0Z$/u

const seconds = () => z.number().nonnegative()
const moment = () => boundedText(ISO, 96).nullable()
const runText = () => boundedText(RUN_TEXT, 200)
/** A kind no request reported is null, and null is no data: never a zero. */
const tokenCount = () => positiveInt(true).nullable()

/** Tokens by kind, as every usage read gives them; the analytics read too. */
export const tokensSchema = strictObject({
  input: tokenCount(),
  cached_read: tokenCount(),
  cache_write_5m: tokenCount(),
  cache_write_1h: tokenCount(),
  output: tokenCount(),
  reasoning: tokenCount(),
})

const spent = {
  tokens: tokensSchema,
  estimated_api_cost_usd: z.number().nonnegative().nullable(),
  /** The tokens of the rows with no cost: what the cost beside it leaves out. */
  unpriced_tokens: positiveInt(true),
}

const lineSchema = strictObject({
  /** Null only on a session's line of what no item took. */
  work_item_id: boundedText(UUID, 36).nullable(),
  /** Null with the title for an item since deleted, and on that same line. */
  reference: boundedText(WORK_ITEM_REFERENCE, 20).nullable(),
  title: boundedText(TITLE, 200).nullable(),
  elapsed_seconds: seconds(),
  agent_seconds: seconds(),
  ...spent,
})

const summary = {
  elapsed_seconds: seconds(),
  agent_seconds: seconds(),
  ...spent,
  cost_basis: z.string().min(1).max(512),
  unpriced_models: z.array(runText()),
  agents: z.array(
    strictObject({
      session_id: runText(),
      /** Null for the session's own run. */
      agent_id: runText().nullable(),
      seconds: seconds(),
      ...spent,
    }),
  ),
  models: z.array(strictObject({ model: runText().nullable(), seconds: seconds(), ...spent })),
  signals: z.array(
    strictObject({ signal: runText().nullable(), seconds: seconds(), share: z.number() }),
  ),
  quality: enumField(['observed', 'estimated', 'mixed'] as const).nullable(),
  estimated_seconds: seconds(),
  by_item: z.array(lineSchema),
}

const excludedSchema = strictObject({
  human: seconds(),
  subagent: seconds(),
  parent: seconds(),
  background: seconds(),
  external: seconds(),
  gap: seconds(),
})

/**
 * A value of what the work ran under. `unknown` is the store not holding it; an `id` of null
 * that is not unknown is none by its nature, such as the class of a session's own agent.
 */
const valueSchema = strictObject({ id: runText().nullable(), unknown: z.boolean() })

const ROLES = ['main', 'subagent', 'advisor'] as const

/** A part of a whole, from 0 to 1; null where there is no whole to divide. */
const share = () => z.number().min(0).max(1).nullable()

/**
 * What the work took of each account's week, the newest first: its share of the cost of the
 * seat's work that week times the week's percent. Weeks are never added together, and the
 * figure leans high: the week's percent holds work no usage row records.
 */
const quotaSchema = strictObject({
  weeks: z.array(
    strictObject({
      account: strictObject({
        organization: runText(),
        /** Null for a seat no account, or two, can be shown to name. */
        account_uuid: runText().nullable(),
      }),
      seat: boundedText(SEAT, 32),
      week_ends_at: boundedText(ISO, 96),
      share: share(),
      /** Null when no reading of the seat's week says how much of it is spent. */
      week_used_percent: z.number().nonnegative().nullable(),
      percent: z.number().nonnegative().nullable(),
    }),
  ),
  /** The part of the work's cost on no seat that can be shown. */
  unknown_share: share(),
})

/** The parts below add up to the item's whole exactly, in milliseconds and millionths of a dollar. */
const part = { seconds: seconds(), ...spent }

/** Every class of what a model's context held; `unattributed` is what no record explains. */
const CONTEXT_CLASSES = [
  'base',
  'instructions',
  'skill',
  'tool',
  'hook',
  'reminder',
  'subagent',
  'user',
  'compaction',
  'output',
  'unattributed',
  'advisor',
] as const

/** A subject as the client wrote it, such as a tool's or a skill's name or a hook's event. */
const SUBJECT = /^[^\u{0}]{1,512}$/u
const subject = () => boundedText(SUBJECT, 512).nullable()

/**
 * A line's figures: what it spent, as a usage line does, with the records it came from, the
 * tokens it added to the context and how many of its tokens were shared out by characters rather
 * than measured, which `attribution` sums up.
 */
const contextMeasures = {
  ...spent,
  calls: positiveInt(true).nullable(),
  appended_tokens: positiveInt(true),
  estimated_tokens: positiveInt(true),
  attribution: enumField(['measured', 'estimated', 'mixed'] as const).nullable(),
}
/** A line, and whether a turn still running holds any of its tokens, which may yet change. */
const contextLine = { ...contextMeasures, provisional: z.boolean() }

/**
 * What the work's context went to, for the same work as the read it stands in: its classes, its
 * first sources by tokens, the rest as one line and what no record explains by reason, which
 * together add up to `total`, the read's own tokens. Null where no work was counted, and in a
 * scope the split does not count an item by: a chain, or a goal's own work without its tree.
 */
const contextSchema = strictObject({
  limit: positiveInt(),
  attribution_basis: z.string().min(1).max(1024),
  total: strictObject(contextMeasures),
  provisional: z.boolean(),
  classes: z.array(strictObject({ class: enumField(CONTEXT_CLASSES), ...contextLine })),
  sources: z.array(
    strictObject({ class: enumField(CONTEXT_CLASSES), subject: subject(), ...contextLine }),
  ),
  rest: strictObject({ count: positiveInt(), ...contextLine }).nullable(),
  unattributed: z.array(strictObject({ reason: subject(), ...contextLine })),
})

const itemUsageSchema = strictObject({
  mcp: mcpCountsSchema.optional(),
  work_item_id: boundedText(UUID, 36),
  reference: boundedText(WORK_ITEM_REFERENCE, 20),
  title: boundedText(TITLE, 200),
  scope: enumField(SCOPES),
  /** Every session that spent on the work or wrote to it, each once. */
  sessions: positiveInt(true),
  ...summary,
  /**
   * In time order; two neighbours never share an account. A change of account is a line under a
   * known account after one under a different known account, with or without lines under an
   * unknown one between them; a line under an unknown account is never a change.
   */
  account_stretches: z.array(
    strictObject({
      account: valueSchema,
      started_at: boundedText(ISO, 96),
      ended_at: boundedText(ISO, 96),
      ...part,
    }),
  ),
  /** Each account, the most time first, with its share of the agents' time. */
  accounts: z.array(strictObject({ account: valueSchema, share: z.number(), ...part })),
  /** Who did the work, with the class it was launched with and its effort, ranked. */
  roles: z.array(
    strictObject({
      role: enumField(ROLES),
      launch_class: valueSchema,
      effort: valueSchema,
      ...part,
    }),
  ),
  quota: quotaSchema,
  context: contextSchema.nullable(),
})

const sessionUsageSchema = strictObject({
  mcp: mcpCountsSchema.optional(),
  session_id: runText(),
  first_at: moment(),
  last_at: moment(),
  ...summary,
  excluded: excludedSchema,
  runs: z.array(
    strictObject({
      agent_id: runText().nullable(),
      client: runText(),
      status: runText(),
      first_at: moment(),
      last_at: moment(),
      read_at: moment(),
      excluded: excludedSchema,
    }),
  ),
  context: contextSchema.nullable(),
})

const answer = <T extends z.ZodType>(usage: T) =>
  strictObject({
    interface_version: z.literal('valkama-planning-api', {
      message: 'expected valkama-planning-api',
    }),
    usage,
  })

const itemAnswer = answer(itemUsageSchema)
const sessionAnswer = answer(sessionUsageSchema)

export type ItemUsage = z.infer<typeof itemUsageSchema>
export type SessionUsage = z.infer<typeof sessionUsageSchema>
export type UsageTokens = ItemUsage['tokens']
export type UsageAgent = ItemUsage['agents'][number]
export type UsageLine = ItemUsage['by_item'][number]
export type UsageRole = ItemUsage['roles'][number]
export type UsageContext = NonNullable<ItemUsage['context']>

async function readUsage(path: string, parameters: URLSearchParams, signal?: AbortSignal) {
  const { response, payload } = await readJsonResponse(`${path}?${parameters}`, { signal })
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`)
  return payload
}

/** An item's usage answer, or a refusal naming what does not fit the contract. */
export function validateItemUsageAnswer(payload: unknown): ItemUsage {
  return parseContract(itemAnswer, payload, 'planning.usage', invalid).usage
}

/** A session's usage answer, or a refusal naming what does not fit the contract. */
export function validateSessionUsageAnswer(payload: unknown): SessionUsage {
  return parseContract(sessionAnswer, payload, 'planning.sessionUsage', invalid).usage
}

export async function fetchItemUsage(
  id: string,
  scope: UsageScope,
  signal?: AbortSignal,
): Promise<ItemUsage> {
  const payload = await readUsage(
    '/api/planning/work-item/usage',
    new URLSearchParams({ id, scope }),
    signal,
  )
  return validateItemUsageAnswer(payload)
}

export async function fetchSessionUsage(
  sessionId: string,
  signal?: AbortSignal,
): Promise<SessionUsage> {
  const payload = await readUsage(
    '/api/planning/session/usage',
    new URLSearchParams({ session_id: sessionId }),
    signal,
  )
  return validateSessionUsageAnswer(payload)
}
