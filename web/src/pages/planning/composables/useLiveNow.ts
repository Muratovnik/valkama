/**
 * The live work a view may mark: what an agent's session is doing now on each item, while the
 * news of it comes.
 *
 * Work going on is a claim about this minute. With the stream lost the page knows of none, so
 * after a while the board, the list and the graph take their marks off together, and the graph,
 * whose field has a status line, says why there. The marks come back with the stream.
 */
import { computed } from 'vue'

import type { LiveWork } from '@/shared/api/liveWorkModel.ts'
import { useLiveWorkStore } from '@/shared/stores/liveWorkStore.ts'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'

/**
 * How long the stream stays lost before the marks go. A browser opens a dropped stream again
 * after three seconds, so an ordinary break ends before that.
 */
const LIVE_LOST_MS = 5000

export function useLiveNow(work: () => Readonly<Record<string, LiveWork>> | undefined) {
  const store = useLiveWorkStore()
  const { shown: liveLost } = useLoadingPresence(() => store.stale, { delay: () => LIVE_LOST_MS })
  const liveNow = computed(() => (liveLost.value ? undefined : work()))
  return { liveLost, liveNow }
}
