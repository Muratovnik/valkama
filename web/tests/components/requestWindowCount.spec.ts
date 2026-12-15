import { defineComponent, h } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import { requestWindowTitle } from '@/app/composables/requestWindowTitle.ts'

import { useInputRequests } from '@/features/input-requests/composables/useInputRequests.ts'

import { fetchInputRequest, fetchInputRequests } from '@/shared/api/inputRequestApi.ts'
import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'

import { answered, requestEntry, requestList } from '../support/inputRequests.ts'

vi.mock('@/shared/api/inputRequestApi.ts', () => ({
  fetchInputRequests: vi.fn(),
  fetchInputRequest: vi.fn(),
}))

const windowView = (context: string, original?: InputRequestEntry, shown = () => false) =>
  defineComponent({
    setup() {
      const read = useInputRequests(
        () => 'all',
        () => false,
        () => Boolean(original),
        shown,
      )
      if (original) read.changed(original)
      return () =>
        h(
          'output',
          original
            ? (read.entries.value[0]?.request.note ?? '')
            : requestWindowTitle(read.count.value, context),
        )
    },
  })

it('refreshes visible answers absent from the pending list, retaining the latest version across windows', async () => {
  const original = answered(requestEntry())
  const newer: InputRequestEntry = {
    ...original,
    request: {
      ...original.request,
      answers: { proceed: false },
      answer_version: 2,
      revision: 3,
      note: 'Other window',
    },
  }
  vi.mocked(fetchInputRequests).mockResolvedValue(requestList([]))
  vi.mocked(fetchInputRequest).mockResolvedValue(newer)
  let show = false
  const wrapper = mount(windowView('Task', original, () => show))
  try {
    await flushPromises()
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(fetchInputRequest).not.toHaveBeenCalled()
    show = true
    window.dispatchEvent(new StorageEvent('storage', { key: 'valkama:question-write' }))
    await flushPromises()
    expect(wrapper.text()).toBe('Other window')
    vi.mocked(fetchInputRequest).mockResolvedValue(original)
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(wrapper.text()).toBe('Other window')
  } finally {
    wrapper.unmount()
  }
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
