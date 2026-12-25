import { boundedText, strictObject, z } from '@/shared/api/contract.ts'
import {
  CONTAINER_STATES,
  PRIORITIES,
  STATE_CATEGORIES,
  WORK_ITEM_KINDS,
  WORK_ITEM_REFERENCE,
} from '@/shared/api/planningModel.ts'
import { planningCoverageSchema, planningTargetSchema } from '@/shared/api/planningTarget.ts'
import { enumField } from '@/shared/api/platformApiGuards.ts'
import { readJsonResponse } from '@/shared/api/readJsonResponse.ts'
import { taskWorkField } from '@/shared/api/taskWorkModel.ts'

// The server bounds a preview in Unicode code points; astral characters occupy two JS units.
const previewPart = z.string().max(240)

const resultSchema = strictObject({
  target: planningTargetSchema,
  item: strictObject({
    work_item_id: z.uuid(),
    planning_space_id: z.uuid(),
    reference: boundedText(WORK_ITEM_REFERENCE, 18),
    title: z.string().min(1).max(200),
    match: strictObject({
      source: enumField([
        'reference',
        'title',
        'description',
        'comment',
        'report',
        'decision',
        'question',
        'answer',
        'summary',
        'label',
        'source',
        'project',
      ] as const),
      before: previewPart,
      hit: previewPart.min(1),
      after: previewPart,
    })
      .refine(({ before, hit, after }) => Array.from(before + hit + after).length <= 120)
      .optional(),
    // The marks a result row draws; a server that predates them sends none.
    kind: enumField(WORK_ITEM_KINDS).optional(),
    priority: enumField(PRIORITIES).optional(),
    // Null for an accepted open goal or stage, which derives `container_state` instead.
    state: strictObject({
      name: z.string().min(1).max(200),
      category: enumField(STATE_CATEGORIES).optional(),
      is_terminal: z.boolean().optional(),
    }).nullable(),
    open: z.boolean(),
    container_state: enumField(CONTAINER_STATES).nullable(),
    claim_ref: z.string().max(200),
    work: taskWorkField().optional(),
  }),
}).refine((result) => result.target.reference === result.item.reference, {
  message: 'Search result does not match its target',
})

const searchSchema = strictObject({
  interface_version: z.literal('valkama-planning-search'),
  query: z
    .string()
    .max(400)
    .refine((value) => Array.from(value).length <= 200),
  limit: z.number().int().min(1).max(100),
  has_more: z.boolean(),
  next_cursor: z.string().min(1).max(67).nullable().optional(),
  items: z.array(resultSchema).max(100),
  coverage: z.array(planningCoverageSchema),
})
  .refine((result) => result.items.length <= result.limit, {
    message: 'Search result exceeds its requested limit',
  })
  .refine(
    ({ has_more, next_cursor }) => next_cursor === undefined || has_more === (next_cursor !== null),
    { message: 'Search continuation does not match the page' },
  )

export type GlobalPlanningSearch = z.infer<typeof searchSchema>

/** What the platform search answers, read strictly. */
export const validateGlobalPlanningSearch = (value: unknown): GlobalPlanningSearch =>
  searchSchema.parse(value)

/**
 * The refusals that stop the whole search rather than one source, by the code
 * the server names them with. Anything else is an ordinary failed request.
 */
const SEARCH_REFUSALS = new Set(['project_registry_unavailable', 'planning_binding_invalid'])
const refusalSchema = z.object({ error: z.object({ message: z.string() }) })

function refusal(response: Response, payload: unknown): Error {
  const parsed = refusalSchema.safeParse(payload)
  const reason = parsed.success ? parsed.data.error.message : ''
  return Object.assign(new Error(`HTTP ${response.status}`), {
    code: SEARCH_REFUSALS.has(reason) ? reason : 'request_failed',
    status: response.status,
  })
}

export async function searchGlobalPlanningWorkItems(
  query: string,
  signal: AbortSignal,
  limit = 50,
  after?: string,
): Promise<GlobalPlanningSearch> {
  const parameters = new URLSearchParams({ q: query, limit: String(limit), work: 'true' })
  if (after !== undefined) parameters.set('after', after)
  const { response, payload } = await readJsonResponse(
    `/api/modules/planning/search?${parameters}`,
    {
      signal,
    },
  )
  signal.throwIfAborted()
  if (!response.ok) throw refusal(response, payload)
  const result = validateGlobalPlanningSearch(payload)
  if (
    result.query !== query ||
    result.limit !== limit ||
    (after !== undefined && result.next_cursor === after)
  )
    throw new Error('Search response mismatch')
  return result
}
