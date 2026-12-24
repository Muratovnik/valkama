/** What the server knows of the sessions a screen names: many at once, since a card names several. */
import { strictObject, z } from '@/shared/api/contract.ts'
import { readJsonResponse } from '@/shared/api/readJsonResponse.ts'

const session = strictObject({
  session_id: z.string().min(1),
  /** Its name in the client that ran it; null where the client gave it none. */
  title: z.string().nullable(),
  /** The name of the folder it worked in; empty where the record holds none. */
  folder: z.string(),
  client: z.enum(['claude', 'codex', 'other']),
  started_at: z.iso.datetime({ offset: true }),
})
const answer = strictObject({ interface_version: z.string(), sessions: z.array(session) })
export type NamedSession = z.infer<typeof session>

/** The most sessions one read names, as the server allows. */
export const NAMED_AT_ONCE = 200

export const validateSessionNames = (payload: unknown): NamedSession[] =>
  answer.parse(payload).sessions

export async function fetchSessionNames(ids: readonly string[]): Promise<NamedSession[]> {
  const query = new URLSearchParams(ids.map((id) => ['session_id', id]))
  const { payload, response } = await readJsonResponse(`/api/planning/sessions?${query}`)
  if (!response.ok) throw new Error(`Session names: ${response.status}`)
  return validateSessionNames(payload)
}
