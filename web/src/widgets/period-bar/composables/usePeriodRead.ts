import { computed, onScopeDispose, shallowRef, watch } from 'vue'

/** Local and shell refreshes join one read. A new view or a write supersedes it. */
export function usePeriodRead(
  view: () => unknown,
  read: (signal: AbortSignal) => Promise<boolean | null>,
) {
  const active = shallowRef<Promise<boolean | null> | null>(null)
  let controller: AbortController | null = null
  onScopeDispose(() => controller?.abort())

  function restart() {
    controller?.abort()
    const asked = new AbortController()
    controller = asked
    active.value = read(asked.signal).finally(() => {
      if (!asked.signal.aborted) active.value = null
    })
    return active.value
  }

  watch(() => JSON.stringify(view()), restart, { immediate: true })
  return {
    reading: computed(() => active.value !== null),
    refresh: () => active.value ?? restart(),
    restart,
  }
}
