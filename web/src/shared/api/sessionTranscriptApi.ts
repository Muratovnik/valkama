import { strictObject, z } from '@/shared/api/contract.ts'
import { readJsonResponse } from '@/shared/api/readJsonResponse.ts'

const key = z.string().min(1)
const target = strictObject({
  session_id: key,
  client: key.optional(),
  agent_id: key.optional(),
  via: key.optional(),
})
const entry = strictObject({
  id: key,
  kind: z.enum(['user', 'assistant', 'tool', 'result', 'subagent']),
  text: z.string().optional(),
  name: z.string().optional(),
  pair_id: z
    .string()
    .regex(/^[0-9a-f]{24}$/u)
    .optional(),
  status: z.enum(['ok', 'error']).optional(),
  at: z.string().optional(),
  detail_token: key.optional(),
  child: target.optional(),
  truncated: z.boolean().optional(),
})
const page = strictObject({
  state: z.enum(['ready', 'unavailable', 'reset']),
  entries: z.array(entry),
  visibility: z.literal('verified_thread_only').optional(),
  before: key.nullable(),
  after: z.string(),
  live: z.boolean(),
  has_newer: z.boolean().default(false),
  skipped: z.number().int().nonnegative(),
})
const detail = strictObject({ text: z.string(), truncated: z.boolean() })

export type TranscriptTarget = z.infer<typeof target>
export type TranscriptEntry = z.infer<typeof entry>
type Cursor = { before: string } | { after: string } | { detail: string }

async function read(target: TranscriptTarget, cursor: Cursor | null, signal: AbortSignal) {
  const params = new URLSearchParams({ session_id: target.session_id })
  if (target.client) params.set('client', target.client)
  if (target.agent_id) params.set('agent_id', target.agent_id)
  if (target.via) params.set('via', target.via)
  if (cursor) for (const [name, value] of Object.entries(cursor)) params.set(name, value)
  const { payload, response } = await readJsonResponse(`/api/session-transcript?${params}`, {
    cache: 'no-store',
    signal,
  })
  if (!response.ok) throw new Error('Transcript unavailable')
  return payload
}

export async function transcriptPage(
  target: TranscriptTarget,
  cursor: Exclude<Cursor, { detail: string }> | null,
  signal: AbortSignal,
) {
  return page.parse(await read(target, cursor, signal))
}

export async function transcriptDetail(
  target: TranscriptTarget,
  token: string,
  signal: AbortSignal,
) {
  return detail.parse(await read(target, { detail: token }, signal))
}
