/**
 * One chain of work: an item's children and everything discovered from them.
 *
 * The read model answers what is in a space; this answers what one piece of work
 * grew into, which no projection of the space can say without walking every
 * discovery edge itself. The server walks them once and sends the members, the
 * edges between them and the scope's history, so the card and the graph read the
 * same answer rather than each reconstructing a different chain. An edge into a
 * member may come from outside the chain, and every edge names its source's
 * reference and state the way a space view's link does.
 *
 * Strict like every planning contract: an unknown field is refused, every list
 * is bounded, and the counts must agree with the members they summarise, because
 * a headline that disagrees with the rows under it is worse than an error.
 */

import {
  blankable,
  boundedText,
  parseContract,
  positiveInt,
  strictObject,
  z,
} from '@/shared/api/contract.ts'
import {
  CLAIM_STATES,
  CONTAINER_STATES,
  linkEndState,
  linkEndStateSaid,
  STATE_CATEGORIES,
  STATE_KEY,
  TITLE,
  WORK_ITEM_KINDS,
  WORK_ITEM_REFERENCE,
} from '@/shared/api/planningModel.ts'
import { withheldField } from '@/shared/api/planningRecordRules.ts'
import { readRefusal } from '@/shared/api/planningRefusal.ts'
import { enumField, invalid, ISO, PROJECT_ID, UUID } from '@/shared/api/platformApiGuards.ts'
import { readJsonResponse } from '@/shared/api/readJsonResponse.ts'
import { taskWorkField } from '@/shared/api/taskWorkModel.ts'

const CHAIN_SCOPES = ['chain', 'tree'] as const
export type ChainScope = (typeof CHAIN_SCOPES)[number]

const count = () => positiveInt(true)
const reference = () => boundedText(WORK_ITEM_REFERENCE, 20)
const title = () => boundedText(TITLE, 200)
/** A day alone, `2030-03-04`. */
export const DAY = /^\d{4}-\d{2}-\d{2}$/u

/** Where an item stands: its state, or null and what it derives for an accepted open container. */
const standing = {
  state: strictObject({
    key: boundedText(STATE_KEY, 32),
    name: title(),
    category: enumField(STATE_CATEGORIES),
    is_terminal: z.boolean(),
  }).nullable(),
  open: z.boolean(),
  container_state: enumField(CONTAINER_STATES).nullable(),
}

const rootSchema = strictObject({
  work_item_id: boundedText(UUID, 36),
  reference: reference(),
  title: title(),
  kind: enumField(WORK_ITEM_KINDS),
  has_children: z.boolean(),
  /**
   * How many members each scope holds, whichever was asked. The root's children are
   * always members of its chain, so equal totals mean both scopes answer the same work.
   */
  totals: strictObject({ chain: count(), tree: count() }),
  /** The goal and stages the root stands under, the goal first. */
  above: z.array(
    strictObject({
      work_item_id: boundedText(UUID, 36),
      reference: reference(),
      title: title(),
      kind: enumField(WORK_ITEM_KINDS),
      ...standing,
    }),
  ),
})

const originSchema = strictObject({
  parent_reference: reference().nullable(),
  parent_title: title().nullable(),
  count: count(),
  open: count(),
})

/**
 * How many member tasks change one project. A task of several projects counts in the row of
 * each, so the rows add up to no total; the row of no project has a null id and name.
 */
const projectCountSchema = strictObject({
  project_id: boundedText(PROJECT_ID, 160).nullable(),
  /** Null when the registry does not name the project or could not be read. */
  display_name: boundedText(/^[^\u{0}]{1,200}$/u, 200).nullable(),
  count: positiveInt(),
})

const daySchema = strictObject({
  day: boundedText(DAY, 10),
  created: count(),
  closed: count(),
  total: count(),
  closed_total: count(),
})

/**
 * Per day with any change, oldest first: created and closed, and the totals so far. The
 * Volumes read gives the pace of its scope in this shape too.
 */
export const chainSeriesSchema = z
  .array(daySchema)
  .refine((days) => days.every((entry, index) => index === 0 || days[index - 1].day < entry.day), {
    message: 'expected ascending days',
  })

/** The last days up to today, and which way they lean. */
export const chainRecentSchema = strictObject({
  days: positiveInt(),
  created: count(),
  closed: count(),
  trend: enumField(['growing', 'converging', 'steady'] as const),
})

const memberSchema = strictObject({
  work_item_id: boundedText(UUID, 36),
  reference: reference(),
  title: title(),
  kind: enumField(WORK_ITEM_KINDS),
  ...standing,
  claim_ref: blankable(128),
  claim_state: enumField(CLAIM_STATES).nullable(),
  parent_reference: reference().nullable(),
  created_at: boundedText(ISO, 96),
  closed_at: boundedText(ISO, 96).nullable(),
  workable: z.boolean(),
  withheld: withheldField().optional(),
  /** Its place in its space's queue, 1 given next; null when the queue does not give it. */
  queue_order: positiveInt().nullable(),
  /** Whether anybody works on it, on a task at work alone. */
  work: taskWorkField().optional(),
})

/**
 * A discovery link between the root and a member, or a block into either from
 * wherever its source lives — so its `from` need not be a member — naming that
 * source: a member waits on it whether or not it belongs to the chain.
 */
const edgeSchema = strictObject({
  from: boundedText(UUID, 36),
  to: boundedText(UUID, 36),
  kind: enumField(['blocks', 'discovered-from'] as const),
  reference: reference().optional(),
  title: title().optional(),
  ...linkEndState,
  work: taskWorkField().optional(),
}).refine(...linkEndStateSaid)

const chainSchema = strictObject({
  root: rootSchema,
  scope: enumField(CHAIN_SCOPES),
  total: count(),
  closed: count(),
  open: count(),
  workable: count(),
  /** The members that stand in a state, by its category; accepted open containers are not here. */
  by_category: z.partialRecord(enumField(STATE_CATEGORIES), count()),
  /** The accepted open goals and stages among the members, by what each derives. */
  by_container_state: z.partialRecord(enumField(CONTAINER_STATES), count()),
  /** The member tasks by project: the most first, the row of no project last. */
  by_project: z.array(projectCountSchema),
  // A chain is as large as the work it grew into; the server caps none of these.
  origins: z.array(originSchema),
  series: chainSeriesSchema,
  recent: chainRecentSchema,
  members: z.array(memberSchema),
  edges: z.array(edgeSchema),
})
  .refine((chain) => chain.open + chain.closed === chain.total, {
    message: 'open and closed add up to the total',
  })
  .refine((chain) => chain.members.length === chain.total, {
    message: 'every member is counted once',
  })

/** Every planning read names its interface beside the payload. */
const responseSchema = strictObject({
  interface_version: z.literal('valkama-planning-api', {
    message: 'expected valkama-planning-api',
  }),
  chain: chainSchema,
})

export type WorkItemChain = z.infer<typeof chainSchema>
export type ChainMember = WorkItemChain['members'][number]
export type ChainDay = WorkItemChain['series'][number]

export function validateWorkItemChain(value: unknown, path = 'planning.chain'): WorkItemChain {
  return parseContract(responseSchema, value, path, invalid).chain
}

/** The server said no, with its own code and the HTTP status it answered with. */
class ChainRequestError extends Error {
  readonly code: string
  readonly status: number

  constructor(code: string, message: string, status: number) {
    super(message)
    this.name = 'ChainRequestError'
    this.code = code
    this.status = status
  }
}

export async function fetchWorkItemChain(
  id: string,
  scope: ChainScope,
  signal?: AbortSignal,
): Promise<WorkItemChain> {
  const parameters = new URLSearchParams({
    id,
    scope,
    member_reasons: 'true',
    blocker_titles: 'true',
    work: 'true',
  })
  const { response, payload } = await readJsonResponse(
    `/api/planning/work-item/chain?${parameters}`,
    { signal },
  )
  if (!response.ok) {
    const refusal = readRefusal(payload)
    throw new ChainRequestError(
      refusal?.error.code ?? 'request_failed',
      refusal?.error.message ?? `HTTP ${response.status}`,
      response.status,
    )
  }
  return validateWorkItemChain(payload)
}
