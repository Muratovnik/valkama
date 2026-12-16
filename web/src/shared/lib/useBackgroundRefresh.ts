import { useEventListener, useIntervalFn } from '@vueuse/core'

/** Each reader decides whether it may poll in a hidden window or during another read. */
export function useBackgroundRefresh(refresh: () => void) {
  useIntervalFn(refresh, 30_000)
  useEventListener(window, 'focus', refresh)
  useEventListener(document, 'visibilitychange', refresh)
}
