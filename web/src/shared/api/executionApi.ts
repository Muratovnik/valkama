/**
 * HTTP ownership for executions: what may be launched, what has run, and attaching.
 *
 * The launch and stop calls move here from `api.ts` so every route that starts,
 * ends or reads an attempt is in one file. Their answers keep the shape they
 * had — a 422 is the runner refusing, not a transport failure — and the three
 * reads validate before a view sees them.
 */

import {
  validateAttached,
  validateCapabilities,
  validateHistory,
} from '@/shared/api/executionModel.ts'
import type { ExecutionCapabilities, ExecutionHistory } from '@/shared/api/executionModel.ts'
import { readRefusal } from '@/shared/api/planningRefusal.ts'
import { secureFetch } from '@/shared/api/secureFetch.ts'
import type {
  LaunchPacket,
  LaunchRefused,
  LaunchStarted,
  LaunchStopped,
} from '@/shared/types/launch.ts'

async function read(input: string): Promise<unknown> {
  const response = await secureFetch(input)
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`)
  return response.json()
}

async function write(input: string, body: unknown): Promise<Response> {
  return secureFetch(input, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/**
 * What each client accepts, whether it is installed, and where an attempt at the
 * named item would run. The reference is optional because the answer about the
 * clients does not depend on it; only the suggested directory does.
 */
export async function fetchExecutionCapabilities(
  reference?: string,
): Promise<ExecutionCapabilities> {
  const query = reference ? `?work_item=${encodeURIComponent(reference)}` : ''
  return validateCapabilities(await read(`/api/execution/capabilities${query}`))
}

/** Every attempt at one work item, newest first. */
export async function fetchExecutionHistory(reference: string): Promise<ExecutionHistory> {
  return validateHistory(
    await read(`/api/execution/history?work_item=${encodeURIComponent(reference)}`),
  )
}

/**
 * Start a work item on an agent. A 422 is the runner refusing, not a transport
 * error: the packet was not startable and the item is exactly as it was.
 */
export async function launchWorkItem(packet: LaunchPacket): Promise<LaunchStarted | LaunchRefused> {
  const response = await write('/api/execution/launch', packet)
  const payload: unknown = await response.json()
  if (!response.ok) {
    if (response.status >= 400 && response.status < 500 && response.status !== 408) {
      const refusal = readRefusal(payload)
      if (refusal) return { error: refusal.error.code, message: refusal.error.message }
      if (
        response.status === 422 &&
        typeof payload === 'object' &&
        payload !== null &&
        'error' in payload &&
        payload.error === 'launch_refused' &&
        'message' in payload &&
        typeof payload.message === 'string'
      )
        return { error: payload.error, message: payload.message }
    }
    throw new Error(`Launch response: HTTP ${String(response.status)}`)
  }
  if (
    typeof payload !== 'object' ||
    !payload ||
    !('launch_id' in payload) ||
    typeof payload.launch_id !== 'string' ||
    !payload.launch_id ||
    !('execution_id' in payload) ||
    typeof payload.execution_id !== 'string' ||
    !payload.execution_id ||
    !('reference' in payload) ||
    payload.reference !== packet.work_item
  )
    throw new Error('Invalid launch confirmation')
  return payload as LaunchStarted
}

/** Stop a launch this process owns; the item keeps its claim and its history. */
export async function stopLaunch(
  reference: string,
  executionId: string,
): Promise<LaunchStopped | LaunchRefused> {
  const response = await write('/api/execution/stop', {
    work_item: reference,
    execution_id: executionId,
  })
  if (response.status === 422) return (await response.json()) as LaunchRefused
  if (!response.ok) throw new Error(`${response.status} ${await response.text()}`)
  return (await response.json()) as LaunchStopped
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
