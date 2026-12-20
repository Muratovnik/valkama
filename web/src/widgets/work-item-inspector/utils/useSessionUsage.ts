import { onBeforeUnmount, shallowRef, watch } from 'vue'

import { fetchSessionUsage } from '@/shared/api/planningUsageApi.ts'
import type { SessionUsage } from '@/shared/api/planningUsageApi.ts'

/** A browser keeps few connections per host, and the card's stream holds one of them. */
const AT_ONCE = 3

/**
 * What each session on the tab took as a whole, read while the tab is open: when it opens and
 * again each time the card's own numbers have been read, so this needs no news of its own. A
 * session whose read fails simply has no total, and an answer stays until the next replaces it.
 */
export function useSessionUsage(sessions: () => readonly string[], version: () => number) {
  const answers = shallowRef<ReadonlyMap<string, SessionUsage>>(new Map())
  const waiting = shallowRef<ReadonlySet<string>>(new Set())
  const failed = shallowRef<ReadonlySet<string>>(new Set())
  let controller: AbortController | undefined
  let queue: string[] = []
  let active = 0

  async function readEach(signal: AbortSignal) {
    for (let session = queue.shift(); session !== undefined; session = queue.shift()) {
      try {
        const answer = await fetchSessionUsage(session, signal)
        if (signal.aborted) return
        answers.value = new Map(answers.value).set(session, answer)
      } catch {
        if (signal.aborted) return
        failed.value = new Set(failed.value).add(session)
      }
      if (signal.aborted) return
      const left = new Set(waiting.value)
      left.delete(session)
      waiting.value = left
    }
    active--
  }

  function pump() {
    while (controller && queue.length && active < AT_ONCE) {
      active++
      void readEach(controller.signal)
    }
  }

  function retry(session: string) {
    if (!failed.value.has(session)) return
    const remaining = new Set(failed.value)
    remaining.delete(session)
    failed.value = remaining
    waiting.value = new Set(waiting.value).add(session)
    queue.unshift(session)
    pump()
  }

  function readAll() {
    controller?.abort()
    controller = new AbortController()
    active = 0
    queue = [...new Set(sessions())]
    failed.value = new Set()
    waiting.value = new Set(queue.filter((session) => !answers.value.has(session)))
    pump()
  }

  watch(() => `${sessions().join(',')}|${version()}`, readAll, { immediate: true })
  onBeforeUnmount(() => controller?.abort())

  return { answers, waiting, failed, retry }
}
