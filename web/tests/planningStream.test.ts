import { afterEach, expect, it, vi } from 'vitest'

import { subscribeLive, subscribePlanning } from '@/shared/api/planningStream.ts'

import { planningReadModel, projectId, spaceRef } from './browser/planningFixtures.ts'
import { busyFrame } from './support/liveFrame.ts'

const sources: Source[] = []
class Source extends EventTarget {
  close = vi.fn()
  constructor(readonly url: string) {
    super()
    sources.push(this)
  }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function subscription() {
  vi.stubGlobal('EventSource', Source)
  const callbacks = { snapshot: vi.fn(), connection: vi.fn(), invalid: vi.fn() }
  const close = subscribePlanning({ project: projectId, ...spaceRef }, callbacks)
  const source = sources.at(-1)
  if (!source) throw new Error('Expected an event source')
  return { source, callbacks, close }
}

it('subscribes to the exact project and store and commits validated snapshots', () => {
  const { source, callbacks, close } = subscription()
  const url = new URL(source.url, 'http://127.0.0.1')
  expect(Object.fromEntries(url.searchParams)).toEqual({
    view: 'planning',
    turns: '1',
    work: 'true',
    project: projectId,
    ...spaceRef,
  })
  expect(callbacks.connection).toHaveBeenLastCalledWith('connecting')
  source.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(planningReadModel) }))
  expect(callbacks.snapshot).toHaveBeenCalledWith(planningReadModel)
  expect(callbacks.connection).toHaveBeenLastCalledWith('live')
  source.dispatchEvent(new Event('error'))
  expect(callbacks.connection).toHaveBeenLastCalledWith('reconnecting')
  source.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(planningReadModel) }))
  expect(callbacks.connection).toHaveBeenLastCalledWith('live')
  close()
})

it('names the revision the page read and is live on `current`, which carries no model', () => {
  vi.useFakeTimers()
  vi.stubGlobal('EventSource', Source)
  const callbacks = { snapshot: vi.fn(), connection: vi.fn(), invalid: vi.fn() }
  const revision = 'b'.repeat(64)
  const close = subscribePlanning({ project: projectId, ...spaceRef }, callbacks, revision)
  const source = sources.at(-1)
  if (!source) throw new Error('Expected an event source')
  expect(new URL(source.url, 'http://127.0.0.1').searchParams.get('since')).toBe(revision)
  source.dispatchEvent(new MessageEvent('current', { data: revision }))
  expect(callbacks.connection).toHaveBeenLastCalledWith('live')
  expect(callbacks.snapshot).not.toHaveBeenCalled()
  // Live without a frame: the silent-stream deadline does not call it reconnecting.
  vi.advanceTimersByTime(15_000)
  expect(callbacks.connection).toHaveBeenLastCalledWith('live')
  // What changes later still arrives as a model.
  source.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(planningReadModel) }))
  expect(callbacks.snapshot).toHaveBeenCalledWith(planningReadModel)
  close()
  source.dispatchEvent(new MessageEvent('current', { data: revision }))
  expect(callbacks.connection).toHaveBeenCalledTimes(3)
  expect(vi.getTimerCount()).toBe(0)
})

it('says an agent changed apart from the model, and only while open', () => {
  vi.stubGlobal('EventSource', Source)
  const agents = vi.fn()
  const snapshot = vi.fn()
  const close = subscribePlanning(
    { project: projectId, ...spaceRef },
    { agents, snapshot, connection: vi.fn() },
  )
  const source = sources.at(-1)
  if (!source) throw new Error('Expected an event source')
  source.dispatchEvent(new MessageEvent('agents', { data: '41' }))
  expect(agents).toHaveBeenCalledOnce()
  expect(snapshot).not.toHaveBeenCalled()
  close()
  source.dispatchEvent(new MessageEvent('agents', { data: '42' }))
  expect(agents).toHaveBeenCalledOnce()
})

it('rejects malformed or differently named spaces and closes the invalid source', () => {
  for (const value of [
    {},
    { ...planningReadModel, planning_space: { ...planningReadModel.planning_space, key: 'OTHER' } },
  ]) {
    const { source, callbacks, close } = subscription()
    source.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(value) }))
    expect(callbacks.snapshot).not.toHaveBeenCalled()
    expect(callbacks.invalid).toHaveBeenCalledOnce()
    expect(callbacks.connection).toHaveBeenLastCalledWith('reconnecting')
    expect(source.close).toHaveBeenCalledOnce()
    close()
    expect(source.close).toHaveBeenCalledOnce()
  }
})

it('disposes the source and ignores callbacks already queued for the previous scope', () => {
  const { source, callbacks, close } = subscription()
  close()
  source.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(planningReadModel) }))
  source.dispatchEvent(new Event('error'))
  expect(callbacks.snapshot).not.toHaveBeenCalled()
  expect(callbacks.connection.mock.calls).toEqual([['connecting']])
  expect(source.close).toHaveBeenCalledOnce()
})

it('reports a silent initial stream without replacing native reconnection and accepts recovery', () => {
  vi.useFakeTimers()
  const { source, callbacks, close } = subscription()
  vi.advanceTimersByTime(15_000)
  expect(callbacks.connection).toHaveBeenLastCalledWith('reconnecting')
  expect(source.close).not.toHaveBeenCalled()
  source.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(planningReadModel) }))
  expect(callbacks.connection).toHaveBeenLastCalledWith('live')
  close()
  expect(vi.getTimerCount()).toBe(0)
})

it('cleans up the initial stream deadline on scope disposal', () => {
  vi.useFakeTimers()
  const { callbacks, close } = subscription()
  close()
  vi.advanceTimersByTime(15_000)
  expect(callbacks.connection.mock.calls).toEqual([['connecting']])
  expect(vi.getTimerCount()).toBe(0)
})

it('hands on the live-work frame the space stream carries, and drops a bad one alone', () => {
  vi.stubGlobal('EventSource', Source)
  const live = vi.fn()
  const invalid = vi.fn()
  const snapshot = vi.fn()
  const close = subscribePlanning(
    { project: projectId, ...spaceRef },
    { live, invalid, snapshot, connection: vi.fn() },
  )
  const source = sources.at(-1)
  if (!source) throw new Error('Expected an event source')
  source.dispatchEvent(new MessageEvent('live', { data: JSON.stringify(busyFrame()) }))
  expect(live).toHaveBeenCalledWith(busyFrame())
  source.dispatchEvent(new MessageEvent('live', { data: JSON.stringify({ spaces: 'none' }) }))
  expect(invalid).toHaveBeenCalledOnce()
  expect(source.close).not.toHaveBeenCalled()
  // The space keeps arriving on the same stream.
  source.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(planningReadModel) }))
  expect(snapshot).toHaveBeenCalledOnce()
  close()
  source.dispatchEvent(new MessageEvent('live', { data: JSON.stringify(busyFrame()) }))
  expect(live).toHaveBeenCalledOnce()
})

it('opens the live view alone for a page with no space stream', () => {
  vi.stubGlobal('EventSource', Source)
  const callbacks = { frame: vi.fn(), connection: vi.fn(), invalid: vi.fn() }
  const close = subscribeLive(callbacks)
  const source = sources.at(-1)
  if (!source) throw new Error('Expected an event source')
  expect(Object.fromEntries(new URL(source.url, 'http://127.0.0.1').searchParams)).toEqual({
    view: 'live',
    turns: '1',
  })
  expect(callbacks.connection).toHaveBeenLastCalledWith('connecting')
  source.dispatchEvent(new MessageEvent('live', { data: JSON.stringify(busyFrame()) }))
  expect(callbacks.frame).toHaveBeenCalledWith(busyFrame())
  expect(callbacks.connection).toHaveBeenLastCalledWith('live')
  source.dispatchEvent(new Event('error'))
  expect(callbacks.connection).toHaveBeenLastCalledWith('reconnecting')
  // A frame that does not read is the whole of this stream gone wrong: it closes.
  source.dispatchEvent(new MessageEvent('live', { data: '{}' }))
  expect(callbacks.invalid).toHaveBeenCalledOnce()
  expect(source.close).toHaveBeenCalledOnce()
  close()
  expect(source.close).toHaveBeenCalledOnce()
})
