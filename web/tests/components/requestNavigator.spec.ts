import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import RequestNavigator from '@/features/input-requests/components/RequestNavigator.vue'

import { i18n } from '@/shared/i18n/index.ts'

it('steps to the inside edge even when native scrolling leaves room for focus', async () => {
  const scroller = document.createElement('div')
  scroller.style.scrollPaddingTop = '5px'
  Object.defineProperties(scroller, {
    clientTop: { value: 1 },
    clientHeight: { value: 300 },
    scrollHeight: { value: 900 },
  })
  scroller.getBoundingClientRect = () => new DOMRect(0, 20, 400, 300)
  const scroll = vi.fn()
  scroller.scrollTo = scroll
  const block = document.createElement('div')
  block.dataset.requestWaiting = ''
  block.style.scrollMarginTop = '16px'
  block.getBoundingClientRect = () => new DOMRect(0, 320, 400, 80)
  Object.defineProperty(block, 'getClientRects', { value: () => [block.getBoundingClientRect()] })
  scroller.append(block)
  document.body.append(scroller)
  const wrapper = mount(RequestNavigator, {
    props: { scroller, total: 1 },
    global: { plugins: [i18n] },
  })
  try {
    await new Promise(requestAnimationFrame)
    await wrapper.get('button').trigger('keydown', { key: 'Home' })
    expect(scroll).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ top: 299 }))
  } finally {
    wrapper.unmount()
    scroller.remove()
  }
})
