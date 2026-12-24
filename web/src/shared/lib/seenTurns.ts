import { useStorage } from '@vueuse/core'

import { deviceToken } from '@/widgets/app-nav/utils/deviceToken.ts'

const STORAGE_KEY = 'valkama-nav-seen'
/** Sessions kept, the latest: an older one is no news whatever this device remembers of it. */
const KEPT = 200

/**
 * Which finished turns the reader has opened since they ended, kept on this device by the time
 * the turn ended and the session's hash, never its id. A conversation nobody opened since is
 * news, and the left panel marks it.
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

  function see(session: string, since: string) {
    if (lastSeen(session) >= since) return
    const next = Object.entries({ ...seen.value, [deviceToken(session)]: since })
    seen.value = Object.fromEntries(
      next.sort(([, a], [, b]) => String(b).localeCompare(String(a))).slice(0, KEPT),
    )
  }
  return { isSeen: (session: string, since: string) => lastSeen(session) >= since, see }
}
