import { flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'

/** A label's field of the bulk change, by the name it is read by. */
export function labelField(wrapper: VueWrapper, name: string) {
  const label = wrapper.findAll('label').find((one) => one.text() === name)
  if (!label) throw new Error(`No field ${name}`)
  return wrapper.get<HTMLInputElement>(`#${CSS.escape(label.attributes('for') ?? '')}`)
}

/** Type a label and go on to the next control without choosing it, as a hurried person does. */
export async function typeLabel(wrapper: VueWrapper, text: string, name = 'Add labels') {
  const field = labelField(wrapper, name)
  field.element.focus()
  await field.setValue(text)
  await flushPromises()
  field.element.blur()
  await flushPromises()
}
