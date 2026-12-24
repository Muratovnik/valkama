import { createPinia, setActivePinia } from 'pinia'

import { enableAutoUnmount } from '@vue/test-utils'
import { afterEach, beforeEach } from 'vitest'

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
