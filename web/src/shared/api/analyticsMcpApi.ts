/** Read Planning writes recorded at the MCP boundary, with the Analytics page's period and scope. */
import { appendUsageFilters } from '@/shared/api/analyticsApi.ts'
import type { UsageFilters } from '@/shared/api/analyticsApi.ts'
import { boundedText, parseContract, positiveInt, strictObject, z } from '@/shared/api/contract.ts'
import { mcpCounts, mcpCountsSchema } from '@/shared/api/mcpActivityModel.ts'
import { WORK_ITEM_REFERENCE } from '@/shared/api/planningModel.ts'
import { invalid, UUID } from '@/shared/api/platformApiGuards.ts'
import { readJsonResponse } from '@/shared/api/readJsonResponse.ts'

const value = z.string().min(1).max(512)
const report = strictObject({
  period: strictObject({
    from: z.iso.datetime({ offset: true }),
    to: z.iso.datetime({ offset: true }),
  }),
  tunnel_reads: positiveInt(true).nullable(),
  tunnel_missed: positiveInt(true).nullable(),
  changed_items: positiveInt(true),
  choices: strictObject({
    executors: z.array(value),
    items: z.array(
      strictObject({
        id: boundedText(UUID, 36),
        reference: boundedText(WORK_ITEM_REFERENCE, 20).nullable(),
      }),
    ),
  }),
  total: mcpCountsSchema,
  tools: z.array(strictObject({ tool: value, writes: positiveInt(true) })),
  rows: z
    .array(
      strictObject({
        session_id: value.nullable(),
        work_item_id: boundedText(UUID, 36).nullable(),
        reference: boundedText(WORK_ITEM_REFERENCE, 20).nullable(),
        client: value.nullable(),
        ...mcpCounts,
      }),
    )
    .max(100),
  truncated: z.boolean(),
})
const answer = strictObject({
  interface_version: z.literal('valkama-analytics-api'),
  activity: report,
})
export type McpActivity = z.infer<typeof report>
export const unsupportedMcpFilters = (filters: UsageFilters) =>
  Object.entries(filters)
    .filter(
      ([dimension, values]) =>
        values?.length && !['executor', 'project', 'work_item'].includes(dimension),
    )
    .map(([dimension]) => dimension)
export function validateMcpActivity(value: unknown) {
  return parseContract(answer, value, 'analytics.mcpActivity', invalid).activity
}
export async function fetchMcpActivity(
  query: {
    filters: UsageFilters
    from: string
    to: string
    utcOffset: number
    space?: string | null
  },
  signal?: AbortSignal,
): Promise<McpActivity> {
  if (unsupportedMcpFilters(query.filters).length)
    throw new RangeError('Unsupported MCP activity filters')
  const parameters = new URLSearchParams({
    from: query.from,
    to: query.to,
    utc_offset: String(query.utcOffset),
  })
  appendUsageFilters(parameters, query.filters)
  if (query.space) parameters.set('space', query.space)
  const { response, payload } = await readJsonResponse(
    `/api/analytics/mcp-activity?${parameters.toString()}`,
    { signal },
  )
  if (!response.ok) throw new Error(`MCP activity HTTP ${String(response.status)}`)
  return validateMcpActivity(payload)
}
