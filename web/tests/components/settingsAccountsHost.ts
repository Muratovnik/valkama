/** Mount the Settings fields and find them by their public labels. */
import { flushPromises, mount } from '@vue/test-utils'
import type { DOMWrapper } from '@vue/test-utils'

import SettingsAccounts from '@/pages/settings/components/SettingsAccounts.vue'

import VButton from '@/shared/ui/VButton.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

import { analyticsI18n } from '../support/analyticsReads.ts'

export const placeholder = (input: DOMWrapper<Element>) => input.attributes('placeholder')

export async function mountAccounts(locale: 'en' | 'ru' = 'en') {
  const wrapper = mount(SettingsAccounts, {
    attachTo: document.body,
    global: { plugins: [analyticsI18n(locale)] },
  })
  await flushPromises()
  return wrapper
}

type Wrapper = Awaited<ReturnType<typeof mountAccounts>>

export const rowsOf = (wrapper: Wrapper) =>
  wrapper.findAll('[data-account-row]').map((row) => ({
    kind: row.attributes('data-account-row'),
    text: row.text(),
  }))

const field = (wrapper: Wrapper, label: string) => {
  const found = wrapper
    .findAllComponents(VTextInput)
    .find((input) => input.props('label') === label)
  if (!found) throw new Error(`no field ${label}`)
  return found.find('input')
}
export const accountField = (wrapper: Wrapper, id: string) =>
  field(wrapper, `Name of account ${id}`)
export const organizationField = (wrapper: Wrapper, id: string) =>
  field(wrapper, `Name of organization ${id}`)

export const valueOf = (input: ReturnType<typeof field>) =>
  (input.element as HTMLInputElement).value

/** Empties an account's field and leaves it, which takes its name away. */
export const clearName = async (wrapper: Wrapper, id: string) => {
  const input = accountField(wrapper, id)
  await input.setValue('')
  await input.trigger('focusout')
}

export const statusOf = (wrapper: Wrapper) => wrapper.find('[role="status"]')

export const retryOf = (wrapper: Wrapper) => {
  const found = wrapper.findAllComponents(VButton).find((button) => button.text() === 'Retry')
  if (!found) throw new Error('no retry')
  return found
}
