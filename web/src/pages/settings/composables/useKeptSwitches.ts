/**
 * Switches kept outside the page: read once, and after a press as whoever keeps them answers.
 * A press shows at once and goes back when it did not hold, with why in `failure`; presses made
 * meanwhile wait their turn, so the last one stands.
 */
import { ref, shallowRef } from 'vue'

import { failureMessage, typedFailure } from '@/shared/api/typedFailure.ts'

export function useKeptSwitches<Kept extends object>(
  read: () => Promise<Kept | null>,
  write: (asked: Partial<Kept>) => Promise<Kept>,
) {
  /** The switches as shown; null while unread, and where there are none here. */
  const shown = shallowRef<Kept | null>(null)
  const loadFailed = ref(false)
  const failure = shallowRef<ReturnType<typeof failureMessage> | null>(null)
  let kept: Kept | null = null
  let last: Promise<void> = Promise.resolve()

  async function load() {
    loadFailed.value = false
    try {
      kept = await read()
      shown.value = kept
    } catch {
      loadFailed.value = true
    }
  }

  function change(asked: Partial<Kept>) {
    if (!shown.value) return
    shown.value = { ...shown.value, ...asked }
    failure.value = null
    const turn = last.then(async () => {
      try {
        kept = await write(asked)
      } catch (error) {
        if (last === turn) failure.value = failureMessage(typedFailure(error))
      }
      if (last === turn) shown.value = kept
    })
    last = turn
  }

  return { change, failure, load, loadFailed, shown }
}
