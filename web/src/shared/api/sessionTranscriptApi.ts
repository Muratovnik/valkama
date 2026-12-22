import { strictObject, z } from '@/shared/api/contract.ts'
import { readJsonResponse } from '@/shared/api/readJsonResponse.ts'

const key = z.string().min(1)
const targetFields = {
  session_id: key,
  client: key.optional(),
  agent_id: key.optional(),
  via: key.optional(),
}
const target = strictObject(targetFields)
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
  continuation: key.optional(),
  child: target.optional(),
  truncated: z.boolean().optional(),
  // The answer that ended a turn, by the client's own record. Older records carry no mark.
  final: z.literal(true).optional(),
})
const child = strictObject({
  target: strictObject({ ...targetFields, agent_id: key }),
  label: z.string(),
  last_activity_at: key.nullable(),
  ended_at: key.nullable(),
})
const progress = strictObject({
  state: z.enum(['ready', 'unavailable', 'unrecognized']),
  tools: z.array(strictObject({ name: key, description: key.optional() })).max(3),
})
const lastSign = strictObject({
  state: z.enum(['ready', 'unavailable']),
  /** When the journal was last written; null with none to read. */
  at: key.nullable(),
  /** The latest call's tool; null when the journal's end holds none. */
  tool: key.nullable(),
  /** Too long ago for work to be going on, by the limit the live queue uses. */
  silent: z.boolean(),
})
const page = strictObject({
  state: z.enum(['ready', 'unavailable', 'reset']),
  entries: z.array(entry),
  children: z.array(child).optional(),
  // What the session goes by now. A subagent has no name of its own here.
  name: strictObject({ title: z.string().nullable(), folder: z.string() }).optional(),
  visibility: z.literal('verified_thread_only').optional(),
  before: key.nullable(),
  after: z.string(),
  live: z.boolean(),
  has_newer: z.boolean().default(false),
  skipped: z.number().int().nonnegative(),
})
const detail = strictObject({
  text: z.string(),
  truncated: z.boolean(),
  continuation: key.optional(),
})

export type TranscriptTarget = z.infer<typeof target>
export type TranscriptEntry = z.infer<typeof entry>
export type SessionSignal = z.infer<typeof lastSign>
export type TranscriptChild = z.infer<typeof child>
type Cursor = { before: string } | { after: string } | { detail: string }

async function read(
  target: TranscriptTarget,
  cursor: Cursor | { progress: string } | null,
  signal: AbortSignal,
) {
  const params = new URLSearchParams({ session_id: target.session_id })
  if (target.client) params.set('client', target.client)
  if (target.agent_id) params.set('agent_id', target.agent_id)
  if (target.via) params.set('via', target.via)
  if (!cursor || 'after' in cursor) params.set('children', '1')
  if (cursor) for (const [name, value] of Object.entries(cursor)) params.set(name, value)
  const { payload, response } = await readJsonResponse(`/api/session-transcript?${params}`, {
    cache: 'no-store',
    headers: { 'X-Valkama-Transcript-Continuation': '3' },
    signal,
  })
  if (!response.ok) throw new Error('Transcript unavailable')
  return payload
}

export async function agentProgress(
  target: TranscriptTarget & { agent_id: string },
  signal: AbortSignal,
) {
  return progress.parse(await read(target, { progress: 'tools' }, signal))
}

export async function sessionSignal(target: TranscriptTarget, signal: AbortSignal) {
  return lastSign.parse(await read(target, { progress: 'signal' }, signal))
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
