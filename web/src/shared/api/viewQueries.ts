/**
 * Colada reads shared by callers in one view. An answer lives until refresh, not for a
 * fixed number of seconds. Refresh lets old readers finish. Closing the page stops them.
 * A caller may leave before its component unmounts, so each call owns a subscription.
 */
import { effectScope, onScopeDispose } from 'vue'

import { useQueryCache } from '@pinia/colada'
import type { UseQueryEntry } from '@pinia/colada'

let nextPage = 0

export function createViewQueries<T>() {
  const cache = useQueryCache()
  const page = ['view', ++nextPage]
  let revision = 0
  const key = (name: string) => [...page, revision, name]

  function renew() {
    revision++
    for (const entry of cache.getEntries({ key: page, active: false })) cache.remove(entry)
  }

  onScopeDispose(() => {
    renew()
    cache.cancelQueries({ key: page })
  }, true)

  async function follow(
    entry: UseQueryEntry<T, Error, undefined>,
    signal?: AbortSignal,
  ): Promise<T> {
    signal?.throwIfAborted()
    const subscribed = revision
    const reader = effectScope(true)
    cache.track(entry, reader)
    // A replacement may subscribe in the same turn as abort(), before finally runs.
    function release() {
      if (!reader.active) return
      reader.stop()
      cache.untrack(entry, reader)
      if (!entry.active && (subscribed !== revision || entry.state.value.status !== 'success')) {
        cache.remove(entry)
      }
    }
    try {
      const state = await waitForAnswer(cache.refresh(entry), signal, release)
      if (state.status !== 'success') throw state.error
      return state.data
    } finally {
      release()
    }
  }

  function get(name: string) {
    const entry = cache.get<T, Error, undefined>(key(name))
    return entry
      ? { data: entry.state.value.data, read: (signal?: AbortSignal) => follow(entry, signal) }
      : undefined
  }

  function read(
    name: string,
    signal: AbortSignal | undefined,
    load: (signal: AbortSignal, current: () => boolean) => Promise<T>,
  ) {
    if (signal?.aborted) return Promise.reject(signal.reason as Error)
    const existing = get(name)
    if (existing) return existing.read(signal)
    const asked = revision
    const entry = cache.ensure<T>({
      key: key(name),
      staleTime: Infinity,
      gcTime: false,
      query: ({ signal }) => load(signal, () => asked === revision),
    })
    return follow(entry, signal)
  }

  return { get, read, renew }
}

/** End only this wait. The shared request belongs to all readers. */
function waitForAnswer<T>(
  answer: Promise<T>,
  signal: AbortSignal | undefined,
  release: () => void,
): Promise<T> {
  if (!signal) return answer
  return new Promise<T>((resolve, reject) => {
    const leave = () => {
      release()
      reject(signal.reason)
    }
    if (signal.aborted) leave()
    else signal.addEventListener('abort', leave, { once: true })
    answer.then(resolve, reject).finally(() => signal.removeEventListener('abort', leave))
  })
}
