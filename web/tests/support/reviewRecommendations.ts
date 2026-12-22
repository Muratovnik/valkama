import { flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'

import RequestRecommendedAll from '@/features/input-requests/components/RequestRecommendedAll.vue'

/** Drive the entry the list hands the window's menu. The browser exercises the menu itself. */
export async function reviewRecommendations(wrapper: VueWrapper) {
  await flushPromises()
  const { entries } = wrapper.getComponent(RequestRecommendedAll).vm
  const entry = entries.find((option) => option.label === 'Review recommendations')
  if (entry?.kind !== 'action' || entry.disabled)
    throw new Error('Review recommendations unavailable')
  entry.select()
  await flushPromises()
}
