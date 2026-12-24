import { useStorage } from '@vueuse/core'

import { recordSeenConversation } from '@/shared/api/turnResultApi.ts'
import { deviceToken } from '@/shared/lib/deviceToken.ts'

const STORAGE_KEY = 'valkama-nav-seen'
/** Sessions kept, the latest: an older one is no news whatever this device remembers of it. */
const KEPT = 200

/**
 * Which finished turns the reader has opened since they ended, kept on this device by the time
 * the turn ended and the session's hash, never its id. A conversation nobody opened since is
 * news: the left panel marks it, and its answer stands among those not read yet. That list is the
 * server's, so seeing a conversation tells it too (`see`); a mark made there is only kept here
 * (`keep`). One word of both, or an answer read in one place stayed news in the other.
 */
export function useSeenTurns() {
  const seen = useStorage<Record<string, string>>(
    STORAGE_KEY,
    {},
    typeof localStorage === 'undefined' ? undefined : localStorage,
    {
      writeDefaults: false,
      onError() {
        // Storage that refuses the write keeps the marks for as long as the page.
      },
    },
  )
  const lastSeen = (session: string) => String(seen.value?.[deviceToken(session)] ?? '')

  function keep(session: string, since: string) {
    if (lastSeen(session) >= since) return false
    const next = Object.entries({ ...seen.value, [deviceToken(session)]: since })
    seen.value = Object.fromEntries(
      next.sort(([, a], [, b]) => String(b).localeCompare(String(a))).slice(0, KEPT),
    )
    return true
  }
  function see(session: string, since: string) {
    // The list keeps an answer whose receipt was lost, and its row is marked there.
    if (keep(session, since)) recordSeenConversation(session, since).catch(() => {})
  }
  return { isSeen: (session: string, since: string) => lastSeen(session) >= since, keep, see }
}
