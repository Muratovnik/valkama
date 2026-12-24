import { createPinia, setActivePinia } from 'pinia'

import { enableAutoUnmount } from '@vue/test-utils'
import { afterEach, beforeEach, vi } from 'vitest'

import type * as LoadingPresence from '@/shared/ui/loadingPresence.ts'

// A wait is shown half a second in and then stays for its minimum, both by the clock. A test on
// the real clock would see it or not by how fast the machine is, so there a wait is never shown;
// a test of what a wait shows drives the clock itself, with a faked `setTimeout`. A test that
// fakes only `Date` still waits on the real clock.
const realTimeout = globalThis.setTimeout
vi.mock('@/shared/ui/loadingPresence.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof LoadingPresence>()
  // Twelve days: half of what a timer takes, as a wait that began in the future adds to it.
  const NEVER_MS = 2 ** 30
  const useLoadingPresence: typeof actual.useLoadingPresence = (waiting, options = {}) =>
    actual.useLoadingPresence(waiting, {
      ...options,
      delay: () =>
        globalThis.setTimeout === realTimeout
          ? NEVER_MS
          : (options.delay?.() ?? actual.LOADING_DELAY_MS),
    })
  return { ...actual, useLoadingPresence }
})

import { forgetLastReads } from '@/shared/lib/lastReads.ts'

// Removing nodes leaves watchers, teleports and document listeners alive in the next test.
enableAutoUnmount((unmount) => {
  afterEach(() => {
    unmount()
    document.body.replaceChildren()
  })
})

// happy-dom draws nothing, so nothing is under way.
document.getAnimations = () => []

// A mark that names a workflow state reads the owner's settings from their store, as the app
// does; a test that installs a store of its own still reaches its own.
beforeEach(() => {
  setActivePinia(createPinia())
  // A card shows what was read of it last, which no test inherits from the one before.
  forgetLastReads()
})
