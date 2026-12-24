/** What is written in a card's comment and outcome comes back with the card, in this tab. */
import { defineComponent, h, ref } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import InspectorDiscussion from '@/widgets/work-item-inspector/components/InspectorDiscussion.vue'
import { provideDraftSpace } from '@/widgets/work-item-inspector/utils/tabDraft.ts'
import { provideDraftGuard } from '@/widgets/work-item-inspector/utils/useDraftGuard.ts'

import { getButton } from '../fixtures/workItem.ts'
import { requestBody, withSecurityBootstrap } from '../support/request.ts'
import { card, plugins, reread, root, track, unmountAll, written } from '../support/threadCard.ts'

const STEP = {
  id: '00000000-0000-4000-8000-000000000901',
  text: 'The date is named',
  done: false,
  claimed_by: '',
  done_by: '',
  by_previous_holder: false,
}

beforeEach(() => sessionStorage.clear())
afterEach(() => {
  unmountAll()
  vi.unstubAllGlobals()
  sessionStorage.clear()
})

function openCard() {
  const item = { ...card([root(1)]), checklist: [STEP] }
  const writable = ref(true)
  const discussion = ref<InstanceType<typeof InspectorDiscussion>>()
  let guard!: ReturnType<typeof provideDraftGuard>
  const render = () =>
    h(InspectorDiscussion, { ref: discussion, item, reread, writable: writable.value })
  const host = defineComponent({
    setup() {
      provideDraftSpace(() => (writable.value ? 'MAIN' : ''))
      guard = provideDraftGuard()
      return render
    },
  })
  const wrapper = mount(host, { attachTo: document.body, global: { plugins } })
  track(wrapper)
  return { discussion, guard, wrapper, writable }
}
const comment = (wrapper: ReturnType<typeof openCard>['wrapper']) =>
  wrapper.get<HTMLTextAreaElement>('.discussion-form textarea')

/** Leave as the card does, with its text kept, and open it again. */
async function reopen({ guard }: ReturnType<typeof openCard>) {
  const left = vi.fn()
  const leaving = guard.leave(left)
  expect(guard.recoverable.value).toBe(true)
  guard.stash()
  await leaving
  expect(left).toHaveBeenCalledOnce()
  unmountAll()
  return openCard()
}

it('brings back a comment with the condition it is about, until it is sent', async () => {
  const first = openCard()
  await first.discussion.value?.discussStep(STEP.id)
  await comment(first.wrapper).setValue('Which date?')
  const back = await reopen(first)
  expect(comment(back.wrapper).element.value).toBe('Which date?')
  expect(back.wrapper.get('.step-context').text()).toContain(STEP.text)

  const sent: unknown[] = []
  vi.stubGlobal(
    'fetch',
    withSecurityBootstrap((_, init) => {
      sent.push(JSON.parse(requestBody(init?.body)))
      return Promise.resolve(Response.json(written(3, 1)))
    }),
  )
  await back.wrapper.get('.discussion-form').trigger('submit')
  await flushPromises()
  expect(sent).toMatchObject([{ body: 'Which date?', checklist_item_id: STEP.id }])
  expect(sessionStorage).toHaveLength(0)
  unmountAll()
  expect(comment(openCard().wrapper).element.value).toBe('')
})

it('checks a comment sent without an answer before the reload, and does not send it twice', async () => {
  const first = openCard()
  await comment(first.wrapper).setValue('Sent once')
  const sent: Record<string, unknown>[] = []
  vi.stubGlobal(
    'fetch',
    withSecurityBootstrap((_, init) => {
      sent.push(JSON.parse(requestBody(init?.body)) as Record<string, unknown>)
      return sent.length === 1
        ? new Promise<Response>(() => {})
        : Promise.resolve(Response.json(written(3, 1)))
    }),
  )
  await first.wrapper.get('.discussion-form').trigger('submit')
  await flushPromises()
  window.dispatchEvent(new Event('pagehide'))
  unmountAll()
  const { wrapper } = openCard()
  await getButton(wrapper, 'Check submission').trigger('click')
  await flushPromises()
  expect(sent).toEqual([sent[0], { author: 'user', check_intent: sent[0] }])
})

it('brings back an outcome with the move it was written for', async () => {
  const first = openCard()
  await first.discussion.value?.askOutcome({ key: 'done', name: 'Done' })
  await first.wrapper.get('.closing-form textarea').setValue('The export names the date')
  const { wrapper } = await reopen(first)
  await wrapper.get('.held-outcome').trigger('click')
  await flushPromises()
  const form = wrapper.get('.closing-form')
  expect(form.get<HTMLTextAreaElement>('textarea').element.value).toBe('The export names the date')
  expect(form.text()).toContain('Done')
})

it('keeps the comment while the card cannot be written for a time', async () => {
  const { wrapper, writable } = openCard()
  await comment(wrapper).setValue('Still here')
  writable.value = false
  await flushPromises()
  writable.value = true
  await flushPromises()
  expect(comment(wrapper).element.value).toBe('Still here')
})
