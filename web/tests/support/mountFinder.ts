import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, vi } from 'vitest'

import GlobalWorkFinder from '@/features/global-find/GlobalWorkFinder.vue'

import { messages } from '@/shared/i18n/index.ts'
import type { SpaceName } from '@/shared/lib/spaceNames.ts'

const i18n = (locale = 'en') => createI18n({ legacy: false, locale, messages })

/** Run one mounted picker at a time with its debounce driven by the test clock. */
export function setupFinder() {
  const wrappers: ReturnType<typeof mount>[] = []

  function finder(spaces: SpaceName[] = [], locale = 'en') {
    const wrapper = mount(GlobalWorkFinder, {
      props: { open: true, spaces },
      attachTo: document.body,
      global: { plugins: [i18n(locale)], stubs: { teleport: true } },
    })
    wrappers.push(wrapper)
    return wrapper
  }

  async function search(wrapper: ReturnType<typeof finder>, query = 'needle') {
    await wrapper.get('[role="combobox"]').setValue(query)
    await vi.advanceTimersByTimeAsync(251)
    await flushPromises()
  }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.resetAllMocks()
  })

  afterEach(async () => {
    for (const wrapper of wrappers.splice(0)) wrapper.unmount()
    await flushPromises()
    vi.useRealTimers()
  })

  return { finder, search, wrappers, i18n }
}
