import { flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'

import type { MenuEntry } from '@/shared/ui/menuEntries.ts'
import VMenu from '@/shared/ui/VMenu.vue'

import { present } from './present.ts'

/** What the menu beside the tabs of «Needs my answer» holds; nothing when it is not there. */
export const inboxMenu = (wrapper: VueWrapper): readonly MenuEntry[] =>
  wrapper
    .findAllComponents(VMenu)
    .find((menu) => menu.props('label') === 'Question actions')
    ?.props('entries') ?? []

export const inboxChoice = (wrapper: VueWrapper, key: string) => {
  const entry = inboxMenu(wrapper).find((found) => found.key === key)
  return entry?.kind === 'choice' ? entry : undefined
}

/** Picks an option of one of its choices, by the words it shows. The browser drives the popup. */
export async function chooseInMenu(wrapper: VueWrapper, key: string, label: string) {
  const entry = present(inboxChoice(wrapper, key), key)
  const option = present(
    entry.options.find((found) => found.label === label),
    label,
  )
  entry.select(option.value)
  await flushPromises()
}

/** The tab a section stands on, whatever number is beside its name. */
export const inboxTab = (wrapper: VueWrapper, name: string) =>
  present(
    wrapper.findAll('[role="tab"]').find((tab) => tab.text().split(' ')[0] === name),
    name,
  )
