import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import type { TranscriptSelection } from '@/shared/lib/sessionReading.ts'
import { sessionFamilyOf } from '@/shared/lib/settings.ts'
import type { ResolvedRef } from '@/shared/types/reference.ts'

export function sessionTarget(
  context: ResolvedRef,
  actor?: (TranscriptTarget & { folder?: string; title?: string }) | null,
): TranscriptSelection | null {
  const client =
    actor?.client ||
    context.client_family ||
    (context.client ? sessionFamilyOf(context.client) : undefined)
  if (!context.resolved || !context.session || client === 'other') return null
  const { agent_id, title, via } = actor ?? {}
  return {
    session_id: context.session,
    ...(agent_id ? { agent_id } : {}),
    ...(via ? { via } : {}),
    ...(client ? { client } : {}),
    ...(title ? { sessionTitle: title } : {}),
  }
}
