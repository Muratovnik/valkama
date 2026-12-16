import { readonly } from 'vue'

import { createSharedComposable, useIntervalFn, useTimestamp } from '@vueuse/core'

/** How often the list's times move on. */
export const MINUTE_MS = 60_000

/**
 * The time rows in the interface count how long from: one clock for every row of every list
 * on the page, which moves once a minute while any row reads it and stops with the last. A
 * row only says how long in whole minutes or hours, so a tick changes words and nothing else:
 * the list is ordered by the frame's times, never by this one.
 */
export const useMinuteClock = createSharedComposable(() =>
  readonly(useTimestamp({ scheduler: (tick) => useIntervalFn(tick, MINUTE_MS) })),
)
