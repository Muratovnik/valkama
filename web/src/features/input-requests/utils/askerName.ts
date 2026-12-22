import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import { actorName, conversationName } from '@/shared/lib/actor.ts'

/**
 * Who asked: the session as every other surface names it, where the server knows it, else the
 * name the agent signed with, which many sessions share. A subagent keeps the name it signed
 * with, since its session's is its parent's.
 */
export function askerName(
  request: Pick<InputRequestEntry['request'], 'author' | 'author_session'>,
): string {
  const asker = request.author_session
  return asker && !asker.agent_id && (asker.title || asker.folder)
    ? conversationName({ ...asker, session: asker.session_id })
    : actorName(request.author)
}
