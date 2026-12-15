/** Missing reply receipts belong to their thread, including a saved draft in this tab. */
import { defineComponent, h } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import InspectorDiscussion from '@/widgets/work-item-inspector/components/InspectorDiscussion.vue'
import { provideDraftSpace } from '@/widgets/work-item-inspector/utils/tabDraft.ts'
import { provideDraftGuard } from '@/widgets/work-item-inspector/utils/useDraftGuard.ts'

import { deferred, getButton } from '../fixtures/workItem.ts'
import { requestBody, withSecurityBootstrap } from '../support/request.ts'
import {
  card,
  inThread,
  plugins,
  replyField,
  reread,
  root,
  thread,
  track,
  unmountAll,
  written,
} from '../support/threadCard.ts'

beforeEach(() => sessionStorage.clear())
afterEach(() => {
  unmountAll()
  vi.unstubAllGlobals()
  sessionStorage.clear()
})

const draftSpace = () => 'MAIN'

function openCard() {
  const item = card([root(1), root(2)])
  const render = () => h(InspectorDiscussion, { item, reread, writable: true })
  const host = defineComponent({
    setup() {
      provideDraftSpace(draftSpace)
      provideDraftGuard()
      return render
    },
  })
  const wrapper = mount(host, { attachTo: document.body, global: { plugins } })
  track(wrapper)
  return wrapper
}

function replies(first: Promise<Response>, second?: Promise<Response>) {
  const requests: Record<string, unknown>[] = []
  vi.stubGlobal(
    'fetch',
    withSecurityBootstrap(async (_, init) => {
      requests.push(JSON.parse(requestBody(init?.body)) as Record<string, unknown>)
      return requests.length === 1 ? first : (second ?? Response.json(written(3, 1)))
    }),
  )
  return requests
}

it('checks the correct thread without marking it resolved or sending a second reply', async () => {
  const wrapper = openCard()
  await inThread(wrapper, 1, 'Reply').trigger('click')
  await replyField(wrapper).setValue('Settled')
  await wrapper.get('.reply-mark input').setValue(true)
  const requests = replies(Promise.resolve(new Response('broken')))
  await wrapper.get('.reply-composer').trigger('submit')
  await flushPromises()
  expect(requests[0]).toMatchObject({ intent_id: expect.any(String), body: 'Settled', reply_to: 1 })
  await inThread(wrapper, 2, 'Reply').trigger('click')
  expect(replyField(wrapper).attributes('disabled')).toBeUndefined()
  await replyField(wrapper).setValue('Another draft')
  await inThread(wrapper, 1, 'Reply').trigger('click')
  expect(replyField(wrapper).attributes('disabled')).toBeDefined()
  await getButton(wrapper, 'Check submission').trigger('click')
  await flushPromises()
  expect(requests).toEqual([requests[0], { author: 'user', check_intent: requests[0] }])
  expect(thread(wrapper, 1).find('.reply-composer').exists()).toBe(false)
  expect(thread(wrapper, 1).text()).toContain('Mark resolved')
  await inThread(wrapper, 2, 'Reply').trigger('click')
  expect(replyField(wrapper).element).toHaveProperty('value', 'Another draft')
})

it('never restores an acknowledged reply while its separate resolution is pending', async () => {
  const wrapper = openCard()
  await inThread(wrapper, 1, 'Reply').trigger('click')
  await replyField(wrapper).setValue('Already sent')
  await wrapper.get('.reply-mark input').setValue(true)
  const mark = deferred<Response>()
  const requests = replies(Promise.resolve(Response.json(written(3, 1))), mark.promise)
  await wrapper.get('.reply-composer').trigger('submit')
  await flushPromises()
  expect(requests).toMatchObject([
    { intent_id: expect.any(String), body: 'Already sent', reply_to: 1 },
    { comment_id: 1, resolution: '' },
  ])
  window.dispatchEvent(new Event('pagehide'))
  unmountAll()
  const restored = openCard()
  await inThread(restored, 1, 'Reply').trigger('click')
  mark.resolve(new Response('broken'))
  await flushPromises()
  expect(replyField(restored).element).toHaveProperty('value', '')
  expect(requests).toHaveLength(2)
})

it.each(['headers', 'body'])(
  'checks the card once and releases other threads after a stalled resolution %s',
  async (phase) => {
    const wrapper = openCard()
    await inThread(wrapper, 1, 'Reply').trigger('click')
    await replyField(wrapper).setValue('Reply accepted')
    await wrapper.get('.reply-mark input').setValue(true)
    const mark = deferred<Response>()
    if (phase === 'body') {
      const stalled = new Response('{}')
      vi.spyOn(stalled, 'json').mockReturnValue(new Promise(() => {}))
      mark.resolve(stalled)
    }
    const requests = replies(Promise.resolve(Response.json(written(3, 1))), mark.promise)
    reread.mockClear()
    vi.useFakeTimers()
    try {
      await wrapper.get('.reply-composer').trigger('submit')
      await flushPromises()
      expect(requests).toHaveLength(2)
      expect(inThread(wrapper, 2, 'Reply').attributes('disabled')).toBeDefined()
      await vi.advanceTimersByTimeAsync(15_000)
      await flushPromises()
      expect(reread).toHaveBeenCalledOnce()
      expect(requests).toHaveLength(2)
      expect(thread(wrapper, 1).text()).toContain(
        'The reply was sent. The resolution is unconfirmed.',
      )
      expect(inThread(wrapper, 2, 'Reply').attributes('disabled')).toBeUndefined()
      await inThread(wrapper, 2, 'Reply').trigger('click')
      expect(replyField(wrapper).attributes('disabled')).toBeUndefined()
    } finally {
      mark.resolve(new Response('broken'))
      await flushPromises()
      vi.useRealTimers()
    }
  },
)

it('saves the in-flight ID, not a resolve choice, when the tab reloads', async () => {
  const wrapper = openCard()
  await inThread(wrapper, 1, 'Reply').trigger('click')
  await replyField(wrapper).setValue('Draft waiting for a receipt')
  await wrapper.get('.reply-mark input').setValue(true)
  const first = deferred<Response>()
  const requests = replies(first.promise)
  await wrapper.get('.reply-composer').trigger('submit')
  await flushPromises()
  window.dispatchEvent(new Event('pagehide'))
  unmountAll()
  const restored = openCard()
  await inThread(restored, 1, 'Reply').trigger('click')
  expect(replyField(restored).element).toHaveProperty('value', 'Draft waiting for a receipt')
  expect(restored.get('.reply-mark input').element).toHaveProperty('checked', false)
  await getButton(restored, 'Check submission').trigger('click')
  await flushPromises()
  expect(requests).toEqual([requests[0], { author: 'user', check_intent: requests[0] }])
  first.resolve(Response.json(written(3, 1)))
  await flushPromises()
  expect(requests).toHaveLength(2)
  unmountAll()
  const reopened = openCard()
  await inThread(reopened, 1, 'Reply').trigger('click')
  expect(replyField(reopened).element).toHaveProperty('value', '')
  expect(replyField(reopened).attributes('disabled')).toBeUndefined()
})
