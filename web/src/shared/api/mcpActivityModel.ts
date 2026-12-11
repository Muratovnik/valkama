/** MCP writes observed by Planning. A write proves an operation, never a duration or token count. */
import { positiveInt, strictObject, z } from '@/shared/api/contract.ts'

export const mcpCounts = {
  pairs: positiveInt(true),
  measured_pairs: positiveInt(true),
  partial_sessions: positiveInt(true),
  writes: positiveInt(true),
  tunnel_writes: positiveInt(true),
  unconfirmed_writes: positiveInt(true),
  sessions: positiveInt(true),
  without_usage: positiveInt(true),
  first_at: z.iso.datetime({ offset: true }).nullable(),
  last_at: z.iso.datetime({ offset: true }).nullable(),
}
export const mcpCountsSchema = strictObject(mcpCounts)
export type McpCounts = z.infer<typeof mcpCountsSchema>
