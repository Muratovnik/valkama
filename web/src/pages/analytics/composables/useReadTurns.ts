/**
 * Whose reads go first on the Analytics page. The server computes one report at a time and takes
 * them as they come, and the page asks some fifteen as it opens, for its rail, its bar and its
 * colours. A section that reads its own answer stood at the end of that queue, so what the reader
 * opened the page for came last, seconds after the figures beside it.
 *
 * While a part of the page waits for its first answer (`ahead`), whatever the page asks for its
 * other parts waits with it (`turn`), and goes once that answer is drawn or has failed; a read
 * already sent goes on. The rest never waits longer than `MOST_HELD`, so a slow answer keeps the
 * rail from its figures no longer than that.
 */
import { computed, inject, nextTick, onScopeDispose, provide, shallowReactive } from 'vue'
import type { InjectionKey } from 'vue'

import { until } from '@vueuse/core'

/** How long the page's other reads wait for the section's own, in milliseconds. */
const MOST_HELD = 4000

interface ReadTurns {
  /** Counts a part among those whose first answer goes first, for as long as `waits` says so. */
  ahead: (waits: () => boolean) => void
  /** The moment a read of another part of the page may be sent; undefined where it is now. */
  turn: () => Promise<void> | undefined
}

const TURNS: InjectionKey<ReadTurns> = Symbol('analytics-read-turns')

/** `leads` says whether the section on show reads an answer of its own. */
export function provideReadTurns(leads: () => boolean): ReadTurns {
  const parts = shallowReactive(new Set<() => boolean>())
  const held = computed(() => [...parts].some((waits) => waits()))
  async function freed() {
    // The page asks as it is set up, before the section in it is.
    await nextTick()
    await until(held).toBe(false, { timeout: MOST_HELD })
  }
  const turns: ReadTurns = {
    ahead(waits) {
      parts.add(waits)
      onScopeDispose(() => parts.delete(waits))
    },
    turn: () => (leads() ? freed() : undefined),
  }
  provide(TURNS, turns)
  return turns
}

/** Tells the page that this part waits for its own first answer; nothing outside the page. */
export function useReadAhead(waits: () => boolean) {
  inject(TURNS, null)?.ahead(waits)
}
