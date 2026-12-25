import { computed, onActivated, onBeforeUnmount, onDeactivated, ref, shallowRef } from 'vue'

import { useBackgroundRefresh } from '@/shared/lib/useBackgroundRefresh.ts'

/** What stands in a block's place: what it holds, or why it holds nothing yet. */
export type BlockState = 'empty' | 'failed' | 'loading' | 'ready'

/**
 * One read behind a list of the home page: made at once, again in the background, and on a press.
 * A background read that fails changes nothing, since what is on show is still what happened;
 * one a press asked for says so (`failed`). `restart` drops what is on show for another choice.
 * `fetch` is given what is on show, null for a list that starts anew. A list put away reads
 * nothing, and reads itself again as it is brought back.
 */
export function useHomeRead<T>(fetch: (signal: AbortSignal, onShow: T | null) => Promise<T>) {
  const read = shallowRef<T | null>(null)
  const failed = ref(false)
  let request: AbortController | undefined
  let away = false

  async function load(pressed = false) {
    if (away || document.visibilityState === 'hidden') return
    request?.abort()
    const { signal } = (request = new AbortController())
    failed.value = false
    try {
      const found = await fetch(signal, read.value)
      if (!signal.aborted) read.value = found
    } catch {
      if (!signal.aborted) failed.value = pressed || read.value === null
    }
  }
  function restart() {
    read.value = null
    void load()
  }
  /** The state of a list with this many rows. */
  const stateOf = (rows: number): BlockState => {
    if (read.value === null) return failed.value ? 'failed' : 'loading'
    return rows ? 'ready' : 'empty'
  }
  void load()
  useBackgroundRefresh(() => void load())
  onBeforeUnmount(() => request?.abort())
  onDeactivated(() => {
    away = true
  })
  onActivated(() => {
    if (!away) return
    away = false
    void load()
  })
  return {
    failed: computed(() => failed.value && read.value !== null),
    load,
    read,
    restart,
    stateOf,
  }
}
