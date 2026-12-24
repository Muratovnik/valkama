/** The read that names sessions, as the server answers it. */
import type { NamedSession } from '@/shared/api/sessionNamesApi.ts'

/** A session the server knows: with no title of its own unless a test gives it one. */
export const namedSession = (id: string, over: Partial<NamedSession> = {}): NamedSession => ({
  session_id: id,
  title: null,
  folder: 'orchard',
  client: 'claude',
  started_at: '2024-01-05T18:00:00Z',
  ...over,
})

export const sessionNamesAnswer = (sessions: NamedSession[]) =>
  Response.json({ interface_version: '1', sessions })
