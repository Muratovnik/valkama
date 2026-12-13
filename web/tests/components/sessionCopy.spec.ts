import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import { i18n } from '@/shared/i18n/index.ts'
import SessionCopy from '@/shared/ui/SessionCopy.vue'

afterEach(() => {
  vi.unstubAllGlobals()
})

it('copies the full id, reports rejection and retries after the session changes', async () => {
  const first = '00000000-0000-4000-8000-000000000001'
  const second = '00000000-0000-4000-8000-000000000002'
  const writeText = vi
    .fn()
    .mockRejectedValueOnce(new Error('denied'))
    .mockResolvedValueOnce(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  const wrapper = mount(SessionCopy, { props: { session: first }, global: { plugins: [i18n] } })
  try {
    const button = wrapper.get('button')
    const status = wrapper.get('[role="status"]')
    expect(button.attributes('aria-label')).toBe(i18n.global.t('transcript.copy'))
    await button.trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith(first)
    expect(status.text()).toBe(i18n.global.t('transcript.copyFailed'))
    await wrapper.setProps({ session: second })
    expect(status.text()).toBe('')
    await button.trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenLastCalledWith(second)
    expect(status.text()).toBe(i18n.global.t('transcript.copied'))
  } finally {
    wrapper.unmount()
  }
})

it('leaves native button activation to the browser and navigation keys to the parent list', async () => {
  const box = document.createElement('div')
  const seen: string[] = []
  box.addEventListener('keydown', (event) => {
    seen.push(event.key)
    if (event.key === 'Enter' || event.key === ' ') event.preventDefault()
  })
  document.body.append(box)
  const wrapper = mount(SessionCopy, {
    attachTo: box,
    props: { session: 'sample-session' },
    global: { plugins: [i18n] },
  })
  try {
    const button = wrapper.get('button').element
    for (const key of ['Enter', ' ', 'ArrowDown', 'Escape']) {
      const press = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key })
      button.dispatchEvent(press)
      expect(press.defaultPrevented).toBe(false)
    }
    expect(seen).toEqual(['ArrowDown', 'Escape'])
  } finally {
    wrapper.unmount()
    box.remove()
  }
})
