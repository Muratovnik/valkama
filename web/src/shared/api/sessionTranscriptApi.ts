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
  // Where a command nobody described begins: the line of its call has no other words.
  command: z.string().optional(),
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
  /** Too long ago for work to be going on, by the limit the panel uses. */
  silent: z.boolean(),
})
const page = strictObject({
  state: z.enum(['ready', 'unavailable', 'reset']),
  entries: z.array(entry),
  children: z.array(child).optional(),
  visibility: z.literal('verified_thread_only').optional(),
  before: key.nullable(),
  after: z.string(),
  live: z.boolean(),
  has_newer: z.boolean().default(false),
  skipped: z.number().int().nonnegative(),
})
const replies = strictObject({
  state: z.enum(['ready', 'unavailable']),
  replies: z.array(
    strictObject({
      id: key,
      /** How the person's message begins, and the answer it got. */
      text: z.string(),
      answer: z.string(),
      at: z.string().optional(),
      /** The cursor that opens the conversation at it. */
      from: key,
    }),
  ),
})
const found = strictObject({
  state: z.enum(['ready', 'unavailable']),
  /** How many messages hold the words; `matches` names the newest of them, oldest first. */
  total: z.number().int().nonnegative(),
  matches: z.array(strictObject({ id: key, from: key })),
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
export type TranscriptReply = z.infer<typeof replies>['replies'][number]
export type TranscriptMatch = z.infer<typeof found>['matches'][number]
type Page = { before: string } | { after: string }
type Cursor = Page | { detail: string } | { find: string } | { replies: '1' }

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
    headers: { 'X-Valkama-Transcript-Continuation': '2' },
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

/** Where the person spoke in the whole conversation, whatever part of it is loaded. */
export async function conversationReplies(target: TranscriptTarget, signal: AbortSignal) {
  return replies.parse(await read(target, { replies: '1' }, signal))
}

/** The messages of the whole conversation that hold `words`, whatever part of it is loaded. */
export async function conversationFind(
  target: TranscriptTarget,
  words: string,
  signal: AbortSignal,
) {
  return found.parse(await read(target, { find: words }, signal))
}

export async function transcriptPage(
  target: TranscriptTarget,
  cursor: Page | null,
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
