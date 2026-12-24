/**
 * HTTP ownership for executions: attaching an observed session to a work item.
 *
 * The routes that launch, stop and read attempts have no caller in the interface.
 */

import { validateAttached } from '@/shared/api/executionModel.ts'
import { secureFetch } from '@/shared/api/secureFetch.ts'

async function write(input: string, body: unknown): Promise<Response> {
  return secureFetch(input, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/**
 * Record that an observed session belongs to a work item, because a person said
 * so. There is no automatic version of this call by design: matching a session
 * to work by time, by directory or by whichever journal is newest is a guess
 * that is wrong exactly when it matters.
 */
export async function attachSession(reference: string, sessionId: string): Promise<string> {
  const response = await write('/api/execution/attach', {
    work_item: reference,
    session_id: sessionId,
  })
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`)
  return validateAttached(await response.json()).execution_id
}
