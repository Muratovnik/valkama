/** What the sign before a question's answers says comes of the first of them, once pressed. */
import type { VueWrapper } from '@vue/test-utils'

export async function firstEffect(wrapper: VueWrapper) {
  const sign = wrapper.get('[data-request-effects] .info-tip-trigger')
  await sign.trigger('click')
  const panel = document.querySelector(`[id="${sign.attributes('aria-controls')}"]`)
  const said = panel?.querySelector('p')?.textContent.trim()
  await sign.trigger('click')
  return said
}
