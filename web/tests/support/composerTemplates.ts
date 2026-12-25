/** The menu of templates over a new task's description. The browser drives the popup itself. */
import { flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'

import ComposerTemplates from '@/features/work-item-compose/ComposerTemplates.vue'

import VMenu from '@/shared/ui/VMenu.vue'

import { present } from './present.ts'

export const templatesOf = (wrapper: VueWrapper) =>
  wrapper
    .getComponent(ComposerTemplates)
    .getComponent(VMenu)
    .props('entries')
    .filter((entry) => entry.kind === 'action')

export async function chooseTemplate(wrapper: VueWrapper, key: string) {
  present(
    templatesOf(wrapper).find((entry) => entry.key === key),
    `the template ${key}`,
  ).select()
  await flushPromises()
}
