import { afterEach, expect, it, vi } from 'vitest'

import { commentWorkItem, createWorkItem, linkWorkItems } from '@/shared/api/planningApi.ts'
import { saveAccountNames, saveQuotaSettings } from '@/shared/api/quotaApi.ts'
import { readJsonResponse } from '@/shared/api/readJsonResponse.ts'
import { attachCommit } from '@/shared/api/unattachedCommitsApi.ts'

import { withSecurityBootstrap } from './support/request.ts'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it.each(['headers', 'body'])(
  'times out a stalled %s read and aborts the request',
  async (phase) => {
    vi.useFakeTimers()
    const pending = new Promise<Response>(() => {})
    const response = new Response('{}')
    vi.spyOn(response, 'json').mockReturnValue(new Promise(() => {}))
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockReturnValue(phase === 'headers' ? pending : Promise.resolve(response))
    vi.stubGlobal('fetch', fetchMock)
    const read = readJsonResponse('/api/planning?project=example')
    const refused = expect(read).rejects.toMatchObject({ code: 'request_timeout' })
    await vi.advanceTimersByTimeAsync(15_000)
    await refused
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  },
)

it.each([
  ['note', () => commentWorkItem({ id: 'MAIN-1', body: 'Words', intent_id: crypto.randomUUID() })],
  [
    'related task',
    () => createWorkItem({ space: 'MAIN', title: 'Plan', intent_id: crypto.randomUUID() }),
  ],
  [
    'submission check',
    () => commentWorkItem({ id: 'MAIN-1', body: 'Words', intent_id: crypto.randomUUID() }, 'check'),
  ],
  ['link', () => linkWorkItems({ id: 'MAIN-1', other: 'MAIN-2', kind: 'blocks' })],
  ['names', () => saveAccountNames({ main: 'Desk' })],
  ['settings', () => saveQuotaSettings({ poll: true })],
  ['commit', () => attachCommit({ reference: 'MAIN-1', repository: 'alpha', hash: 'abc1234' })],
] as const)('times out a stalled %s receipt without replaying the write', async (_, send) => {
  vi.useFakeTimers()
  const replies: Response[] = []
  const calls = vi.fn<typeof fetch>(async (input) => {
    if (input === '/api/security/bootstrap')
      return new Response(JSON.stringify({ session_token: 'a'.repeat(64) }))
    const response = new Response('{}')
    vi.spyOn(response, 'json').mockReturnValue(new Promise(() => {}))
    replies.push(response)
    return response
  })
  vi.stubGlobal('fetch', calls)
  const failed = vi.fn()
  const pending = send().catch(failed)
  await vi.advanceTimersByTimeAsync(15_000)
  expect(replies).toHaveLength(1)
  expect(failed).toHaveBeenCalledWith(expect.objectContaining({ code: 'request_timeout' }))
  expect(calls.mock.calls.at(-1)?.[1]?.signal?.aborted).toBe(true)
  await pending
})

it.each([
  null,
  {},
  { from: 'MAIN-1', to: 'MAIN-2', kind: 'relates-to', removed: false },
  { from: 'MAIN-1', to: 'MAIN-2', kind: 'blocks', removed: true },
  { from: 'MAIN-1', to: 'MAIN-1', kind: 'blocks', removed: false },
  { from: 'MAIN-2', to: 'MAIN-1', kind: 'blocks', removed: false },
])('rejects a link answer that does not confirm the requested change: %j', async (receipt) => {
  vi.stubGlobal(
    'fetch',
    withSecurityBootstrap(async () => Response.json(receipt)),
  )
  await expect(
    linkWorkItems({ id: 'MAIN-1', other: 'MAIN-2', kind: 'blocks' }),
  ).rejects.toMatchObject({ code: 'platform_api_contract_invalid' })
})

it('leaves a long write without a reconciliation path alone', async () => {
  vi.useFakeTimers()
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input) => {
      if (input === '/api/security/bootstrap')
        return new Response(JSON.stringify({ session_token: 'a'.repeat(64) }))
      await new Promise<void>((resolve) => setTimeout(resolve, 15_001))
      return new Response('{"done":true}')
    }),
  )
  const pending = readJsonResponse('/api/operation', { method: 'POST' })
  const success = expect(pending).resolves.toMatchObject({ payload: { done: true } })
  await vi.advanceTimersByTimeAsync(15_001)
  await success
})

it('cleans up a completed read without changing response status or JSON', async () => {
  vi.useFakeTimers()
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{"reason":"unavailable"}', { status: 409 })),
  )
  const result = await readJsonResponse('/api/planning')
  expect(result.response.status).toBe(409)
  expect(result.payload).toEqual({ reason: 'unavailable' })
  expect(vi.getTimerCount()).toBe(0)
})

it('preserves caller cancellation and clears the deadline', async () => {
  vi.useFakeTimers()
  vi.stubGlobal(
    'fetch',
    vi.fn(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Cancelled', 'AbortError')),
          )
        }),
    ),
  )
  const controller = new AbortController()
  const result = readJsonResponse('/api/modules', { signal: controller.signal })
  const refused = expect(result).rejects.toMatchObject({ name: 'AbortError' })
  controller.abort()
  await refused
  expect(vi.getTimerCount()).toBe(0)
})

it('preserves cancellation while the JSON body is still arriving', async () => {
  vi.useFakeTimers()
  const controller = new AbortController()
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          new ReadableStream({
            start(stream) {
              controller.signal.addEventListener('abort', () =>
                stream.error(controller.signal.reason),
              )
            },
          }),
        ),
    ),
  )
  const read = readJsonResponse('/api/planning', { signal: controller.signal })
  const refused = expect(read).rejects.toMatchObject({ name: 'AbortError' })
  await vi.advanceTimersByTimeAsync(0)
  controller.abort()
  await refused
  expect(vi.getTimerCount()).toBe(0)
})
