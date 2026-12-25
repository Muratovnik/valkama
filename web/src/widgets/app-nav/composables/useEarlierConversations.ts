/**
 * The conversations a search of the panel finds beyond its list: the live-work frame carries the
 * ones whose client is open, and a person looks for a closed one here just as well. The server
 * finds them by the name and the folder among the sessions heard from last, a few at a time, so
 * more of the name brings the one sought and no page of them is needed.
 *
 * What the last words found stands while the next answer is on its way, so the rows do not go and
 * come back between two letters; the list draws of it what the new words are still in (`settled`).
 */
import { onScopeDispose, shallowRef, watch } from 'vue'

import { useDebounceFn } from '@vueuse/core'

import { searchSessions } from '@/shared/api/sessionNamesApi.ts'
import type { NamedSession } from '@/shared/api/sessionNamesApi.ts'
import { TEXT_LIMITS } from '@/shared/lib/textLimit.ts'

/** How long typing rests before the words are searched. */
const PAUSE = 200
/** One letter starts a word of nearly every name. */
const FEWEST = 2

export function useEarlierConversations(words: () => string) {
  const found = shallowRef<readonly NamedSession[]>([])
  /** What was found was found by the words that stand now. */
  const settled = shallowRef(true)
  /** The last search ended without an answer, so nothing found says nothing. */
  const failed = shallowRef(false)
  const rested = useDebounceFn(run, PAUSE)
  let controller: AbortController | null = null

  function stop() {
    rested.cancel()
    controller?.abort()
    controller = null
  }
  onScopeDispose(stop)

  async function run(query: string) {
    const current = new AbortController()
    controller = current
    let sessions: readonly NamedSession[] = []
    try {
      sessions = await searchSessions(query, current.signal)
    } catch {
      if (controller === current) failed.value = true
    }
    if (controller !== current) return
    found.value = sessions
    settled.value = true
  }

  watch(
    () => words().trim(),
    (query) => {
      stop()
      failed.value = false
      const asked = query.length >= FEWEST && query.length <= TEXT_LIMITS.query
      settled.value = !asked
      if (asked) void rested(query)
      else found.value = []
    },
  )
  return { failed, found, settled }
}
