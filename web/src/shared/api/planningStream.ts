/**
 * The streams of the planning boundary: a space's own, and the live-work frame alone. What
 * they carry is validated here, as `planningApi.ts` validates what it reads.
 */

import { validateLiveFrame } from '@/shared/api/liveFrameModel.ts'
import type { LiveFrame } from '@/shared/api/liveFrameModel.ts'
import { query } from '@/shared/api/planningApi.ts'
import type { PlanningSpaceTarget } from '@/shared/api/planningApi.ts'
import { validateReadModel } from '@/shared/api/planningModel.ts'
import type { PlanningReadModel } from '@/shared/api/planningModel.ts'

export type PlanningConnectionState = 'connecting' | 'live' | 'reconnecting'

/** A frame of `event: live`, or the reason it is not one. */
function readLiveFrame(event: MessageEvent<string>): LiveFrame {
  return validateLiveFrame(JSON.parse(event.data) as unknown)
}

/**
 * The space's stream. Beside the space's model it carries the live-work frame, which
 * is the whole store's and not the space's: a frame that does not read is dropped
 * alone and said through `invalid`, and the space goes on arriving.
 *
 * `since` is the revision of the model the page has just read. The stream then sends
 * no first frame that would repeat it, only `current` in its place, which says the
 * stream is open as a frame would. A change that landed after that read still comes.
 *
 * Both streams are a bare `EventSource`, not VueUse's `useEventSource`, because that one
 * hands frames over as refs holding the latest `event` and `data`: a frame equal to the one
 * before it, such as an `agents` signal or the model resent after a reconnect, changes
 * neither ref and reaches no watcher, and a watcher sees one value for frames that land
 * before it runs. Here every frame reaches its listener, in the order it arrived. Its
 * `status` also turns `CLOSED` on every error, while the browser is still reconnecting.
 */
export function subscribePlanning(
  target: PlanningSpaceTarget,
  callbacks: {
    /** Something was recorded about an agent, which no frame of the model says. */
    agents?: () => void
    connection: (state: PlanningConnectionState) => void
    invalid?: (error: unknown) => void
    /** Where work is going on now, across the primary store. */
    live?: (frame: LiveFrame) => void
    snapshot: (model: PlanningReadModel) => void
  },
  since?: string,
): () => void {
  callbacks.connection('connecting')
  const source = new EventSource(
    `/api/events${query({ view: 'planning', ...target, since, turns: '1', work: 'true' })}`,
  )
  let closed = false
  const firstSnapshotDeadline = setTimeout(() => {
    if (!closed) callbacks.connection('reconnecting')
  }, 15_000)
  function close() {
    if (closed) return
    closed = true
    clearTimeout(firstSnapshotDeadline)
    source.removeEventListener('message', onMessage)
    source.removeEventListener('current', onCurrent)
    source.removeEventListener('agents', onAgents)
    source.removeEventListener('live', onLive)
    source.removeEventListener('error', onError)
    source.close()
  }
  function onLive(event: MessageEvent<string>) {
    if (closed) return
    try {
      callbacks.live?.(readLiveFrame(event))
    } catch (error) {
      callbacks.invalid?.(error)
    }
  }
  function onMessage(event: MessageEvent<string>) {
    if (closed) return
    try {
      const model = validateReadModel(JSON.parse(event.data) as unknown)
      if (model.planning_space?.key !== target.space_key)
        throw new Error('Planning stream returned a different space')
      clearTimeout(firstSnapshotDeadline)
      callbacks.snapshot(model)
      callbacks.connection('live')
    } catch (error) {
      close()
      callbacks.connection('reconnecting')
      callbacks.invalid?.(error)
    }
  }
  /** The model the page read is the one the stream would have sent. */
  function onCurrent() {
    if (closed) return
    clearTimeout(firstSnapshotDeadline)
    callbacks.connection('live')
  }
  function onAgents() {
    if (!closed) callbacks.agents?.()
  }
  function onError() {
    clearTimeout(firstSnapshotDeadline)
    if (!closed) callbacks.connection('reconnecting')
  }
  source.addEventListener('message', onMessage)
  source.addEventListener('current', onCurrent)
  source.addEventListener('agents', onAgents)
  source.addEventListener('live', onLive)
  source.addEventListener('error', onError)
  return close
}

/**
 * The live-work frame alone, for a page with no space stream: a tab holds one stream,
 * so the shell opens this only while no space's stream is open, and at its start until
 * a space's stream has delivered its own frame. It is the whole of what this stream
 * says, so a frame that does not read closes it as a bad model closes a space's
 * stream, and the connection says it is reconnecting.
 */
export function subscribeLive(callbacks: {
  connection: (state: PlanningConnectionState) => void
  frame: (frame: LiveFrame) => void
  invalid?: (error: unknown) => void
}): () => void {
  callbacks.connection('connecting')
  const source = new EventSource(`/api/events${query({ view: 'live', turns: '1' })}`)
  let closed = false
  function close() {
    if (closed) return
    closed = true
    source.removeEventListener('live', onLive)
    source.removeEventListener('error', onError)
    source.close()
  }
  function onLive(event: MessageEvent<string>) {
    if (closed) return
    try {
      callbacks.frame(readLiveFrame(event))
      callbacks.connection('live')
    } catch (error) {
      close()
      callbacks.connection('reconnecting')
      callbacks.invalid?.(error)
    }
  }
  function onError() {
    if (!closed) callbacks.connection('reconnecting')
  }
  source.addEventListener('live', onLive)
  source.addEventListener('error', onError)
  return close
}
