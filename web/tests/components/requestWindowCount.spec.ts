import { defineComponent, h } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import { requestWindowTitle } from '@/app/composables/requestWindowTitle.ts'

import { useInputRequests } from '@/features/input-requests/composables/useInputRequests.ts'

import { fetchInputRequests } from '@/shared/api/inputRequestApi.ts'

import { requestEntry, requestList } from '../support/inputRequests.ts'

vi.mock('@/shared/api/inputRequestApi.ts', () => ({
  fetchInputRequests: vi.fn(),
  fetchInputRequest: vi.fn(),
}))

const windowView = (context: string) =>
  defineComponent({
    setup() {
      const read = useInputRequests(() => 'all')
      return () => h('output', requestWindowTitle(read.count.value, context))
    },
  })

it('rereads in a hidden window after a write in another and keeps each window’s own context', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState')
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
  const waiting = [requestEntry()]
  vi.mocked(fetchInputRequests).mockImplementation(async () => requestList([...waiting]))
  const a = mount(windowView('TASK-7'))
  const b = mount(windowView('Work'))
  try {
    await flushPromises()
    expect(a.text()).toBe('(1) TASK-7 · Valkama')
    expect(b.text()).toBe('(1) Work · Valkama')
    waiting.pop()
    window.dispatchEvent(new StorageEvent('storage', { key: 'other' }))
    await flushPromises()
    expect(b.text()).toBe('(1) Work · Valkama')
    window.dispatchEvent(new StorageEvent('storage', { key: 'valkama:question-write' }))
    await flushPromises()
    expect(a.text()).toBe('TASK-7 · Valkama')
    expect(b.text()).toBe('Work · Valkama')
    expect(requestWindowTitle('unknown', 'TASK-8')).toBe('(?) TASK-8 · Valkama')
    expect(requestWindowTitle({ value: 3, incomplete: true }, 'TASK-8')).toBe(
      '(3+) TASK-8 · Valkama',
    )
  } finally {
    a.unmount()
    b.unmount()
    if (descriptor) Object.defineProperty(document, 'visibilityState', descriptor)
    else Reflect.deleteProperty(document, 'visibilityState')
  }
})
