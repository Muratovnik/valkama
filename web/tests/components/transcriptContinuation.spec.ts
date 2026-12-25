import { flushPromises } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import { LOADING_DELAY_MS } from '@/shared/ui/loadingPresence.ts'

import { deferred } from '../fixtures/workItem.ts'
import {
  message,
  mountConversation,
  page,
  serveTranscript,
} from '../support/transcriptConversation.ts'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('keeps a legacy preview readable without offering a missing continuation', async () => {
  const entry = { ...message('legacy'), truncated: true }
  const load = vi.fn(async (_url: string, _init?: RequestInit) =>
    Response.json(page([entry], null, 'head', false)),
  )
  serveTranscript(load)
  const wrapper = mountConversation()
  try {
    await flushPromises()
    const headers = new Headers(load.mock.calls[0]?.[1]?.headers)
    expect(headers.get('X-Valkama-Transcript-Continuation')).toBe('2')
    const row = wrapper.get('li')
    expect(row.text()).toContain('legacy')
    expect(row.text()).toContain('only a preview')
    expect(row.find('button').exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})

it.each([200, 403, 404])(
  'reads a previous message in place with detail status %i',
  async (status) => {
    const text = 'ответ '.repeat(280)
    const older = { ...message('older'), text, truncated: true, continuation: 'start' }
    const load = vi.fn(async (url: string) => {
      const params = new URL(url, 'http://localhost').searchParams
      if (params.get('detail') === 'start')
        return Response.json(
          { text: 'продолжение ', truncated: true, continuation: 'tail' },
          { status },
        )
      if (params.get('detail') === 'tail')
        return Response.json({ text: 'Конец!', truncated: false })
      if (params.has('before')) return Response.json(page([older], null, 'old', false))
      return Response.json(page([message('short')], 'before', 'head', false))
    })
    serveTranscript(load)
    const wrapper = mountConversation()
    try {
      await flushPromises()
      expect(wrapper.get('li').find('button').exists()).toBe(false)
      Object.defineProperty(wrapper.get('[role="region"]').element, 'clientHeight', { value: 100 })
      await wrapper.get('[role="region"]').trigger('scroll')
      await flushPromises()
      const row = wrapper.get('[data-transcript-entry="older"]')
      expect(load).toHaveBeenCalledTimes(2)
      expect(row.get('button').text()).toBe('Show full message')
      await row.get('button').trigger('click')
      await flushPromises()
      expect(row.text()).toContain(text.trim())
      if (status === 200) {
        expect(row.text()).toContain(`${text}продолжение Конец!`)
        await row.get('button').trigger('click')
        expect(row.text()).not.toContain('Конец!')
        expect(load).toHaveBeenCalledTimes(4)
      } else {
        expect(row.get('[role="status"]').text()).toContain('unavailable')
        expect(row.find('button').exists()).toBe(false)
        expect(load).toHaveBeenCalledTimes(3)
      }
    } finally {
      wrapper.unmount()
    }
  },
)

it('says inside the scrolled conversation that an earlier page is being read', async () => {
  vi.useFakeTimers()
  const earlier = deferred<Response>()
  const load = vi.fn(async (url: string) =>
    new URL(url, 'http://localhost').searchParams.has('before')
      ? earlier.promise
      : Response.json(page([message('short')], 'before', 'head', false)),
  )
  serveTranscript(load)
  const wrapper = mountConversation()
  try {
    await flushPromises()
    const region = wrapper.get('[role="region"]')
    const signs = () => region.findAll('[role="status"]').map((status) => status.text())
    expect(signs()).toEqual([])
    Object.defineProperty(region.element, 'clientHeight', { value: 100 })
    await region.trigger('scroll')
    await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS)
    expect(signs()).toEqual(['Loading'])
    // Before the entries, so it lies over none of them.
    const sign = region.get('[role="status"]').element
    expect(sign.compareDocumentPosition(region.get('ol').element)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    earlier.resolve(Response.json(page([message('older')], null, 'old', false)))
    await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS)
    expect(region.findAll('li')).toHaveLength(2)
    expect(signs()).toEqual([])
  } finally {
    wrapper.unmount()
  }
})
