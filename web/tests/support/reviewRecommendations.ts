import { flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'

import VMenu from '@/shared/ui/VMenu.vue'

/** Drive the selected entry. The browser exercises the portalled menu and its focus. */
export async function reviewRecommendations(wrapper: VueWrapper) {
  await flushPromises()
  const menu = wrapper.get('.request-toolbar').getComponent(VMenu)
  const entry = menu.props('entries').find((option) => option.label === 'Review recommendations')
  if (entry?.kind !== 'action' || entry.disabled)
    throw new Error('Review recommendations unavailable')
  entry.select()
  await flushPromises()
}
