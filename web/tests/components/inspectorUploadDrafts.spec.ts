/** A file in flight has no text the card could stash or pass to a different form. */
import { defineComponent, h } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import InspectorDiscussion from '@/widgets/work-item-inspector/components/InspectorDiscussion.vue'
import { provideDraftSpace } from '@/widgets/work-item-inspector/utils/tabDraft.ts'
import { provideDraftGuard } from '@/widgets/work-item-inspector/utils/useDraftGuard.ts'

import { provideEditorImages } from '@/shared/ui/useEditorImages.ts'

import { deferred, getButton } from '../fixtures/workItem.ts'
import { answered, requestEntry } from '../support/inputRequests.ts'
import { present } from '../support/present.ts'
import { reviewFields } from '../support/reviewQuestion.ts'
import {
  card,
  inThread,
  key,
  plugins,
  reread,
  root,
  thread,
  track,
  unmountAll,
} from '../support/threadCard.ts'

afterEach(() => {
  unmountAll()
  sessionStorage.clear()
})

const fieldName = 'Comment or an answer of your own: Proceed'
const names = {
  reply: 'Your reply',
  list: 'Comment on the marks',
  point: 'Comment: P9 Units in a table row and a filter by unit',
  steps: 'Comment: Steps',
  // An answer already chosen takes a comment beside it.
  change: 'Comment: Proceed',
  answer: fieldName,
}
const draftSpace = () => 'MAIN'

async function opened(kind: keyof typeof names) {
  const upload = deferred<{ path: string }>()
  const keep = vi.fn(() => upload.promise)
  const item = card([root(1), root(2)])
  const question = kind === 'change' ? answered(requestEntry()) : requestEntry()
  if (kind === 'point' || kind === 'steps') question.request.fields = reviewFields
  if (kind === 'list') {
    question.request = {
      ...question.request,
      kind: 'question',
      comment_id: 1,
      fields: [
        {
          id: 'items',
          label: 'Jobs',
          type: 'multi_choice',
          required: false,
          options: [{ id: 'a', label: 'Add' }],
        },
      ],
    }
  }
  let guard!: ReturnType<typeof provideDraftGuard>
  const render = () =>
    h(InspectorDiscussion, { item, reread, writable: true, questions: [question] })
  const host = defineComponent({
    setup() {
      provideEditorImages(keep)
      provideDraftSpace(draftSpace)
      guard = provideDraftGuard()
      return render
    },
  })
  const wrapper = mount(host, { attachTo: document.body, global: { plugins } })
  track(wrapper)
  if (kind === 'change') await getButton(wrapper, 'Change answer').trigger('click')
  if (kind === 'steps') {
    expect(wrapper.find('.request-point-hang').exists()).toBe(false)
    const point = present(
      wrapper.findAll('.request-point').find((row) => row.text().includes('P4 ')),
      'P4',
    )
    await point.get('.request-point-toggle').trigger('click')
    await present(
      point.findAll('[role="radio"]').find((node) => node.text() === 'Accept'),
      'Accept',
    ).trigger('click')
    await flushPromises()
  }
  const name = names[kind]
  if (kind === 'reply') await inThread(wrapper, 1, 'Reply').trigger('click')
  else await getButton(wrapper, name).trigger('click')
  await flushPromises()
  const field = wrapper.get<HTMLTextAreaElement>(`textarea[aria-label="${name}"]`)
  if (kind !== 'steps') expect(guard.unsaved.value).toEqual([])
  const data = new DataTransfer()
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  data.items.add(new File([png], 'only.png', { type: 'image/png' }))
  field.element.dispatchEvent(
    new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
  )
  await flushPromises()
  expect(keep).toHaveBeenCalledOnce()
  expect(field.element.value).toBe('')
  const finish = async () => {
    upload.resolve({ path: `/api/images/${'a'.repeat(64)}` })
    await flushPromises()
  }
  return { wrapper, field, guard, upload, finish }
}

it.each(['reply', 'answer', 'list'] as const)(
  'guards a pending image-only %s without offering to save the unfinished image',
  async (kind) => {
    const { field, guard, finish } = await opened(kind)
    const leave = vi.fn()
    const requested = guard.leave(leave)
    expect(guard.asking.value).toBe(true)
    expect(guard.unsaved.value).toEqual([kind === 'reply' ? 'reply' : 'answer'])
    expect(guard.recoverable.value).toBe(false)
    guard.stash()
    expect(leave).not.toHaveBeenCalled()
    guard.keep()
    await requested
    expect(leave).not.toHaveBeenCalled()
    await field.setValue('Words')
    expect(guard.recoverable.value).toBe(false)
    await finish()
    expect(field.element.value).toContain('only.png')
    expect(field.element.value).toContain('Words')
    expect(guard.recoverable.value).toBe(true)
  },
)

it('keeps a reply in its original thread until its picture is ready or explicitly discarded', async () => {
  const { wrapper, field, guard, finish } = await opened('reply')
  key(field, 'Enter', { ctrlKey: true })
  await flushPromises()
  const other = inThread(wrapper, 2, 'Reply')
  expect(other.attributes('disabled')).toBeDefined()
  await other.trigger('click')
  expect(thread(wrapper, 1).find('textarea').exists()).toBe(true)
  key(field, 'Escape')
  await flushPromises()
  await getButton(wrapper, 'Discard draft').trigger('click')
  await flushPromises()
  expect(guard.unsaved.value).toEqual([])
  await inThread(wrapper, 2, 'Reply').trigger('click')
  await finish()
  expect(thread(wrapper, 2).get<HTMLTextAreaElement>('textarea').element.value).toBe('')
})

it('keeps an empty answer note open during upload and releases it after failure', async () => {
  const { wrapper, field, guard, upload } = await opened('answer')
  await getButton(wrapper, fieldName).trigger('click')
  expect(field.element.isConnected).toBe(true)
  upload.reject(new Error('unavailable'))
  await flushPromises()
  expect(guard.unsaved.value).toEqual([])
  const leave = vi.fn()
  await guard.leave(leave)
  expect(leave).toHaveBeenCalledOnce()
})

it('asks before cancelling a previously unchanged answer with a picture in flight', async () => {
  const { wrapper, field, finish } = await opened('change')
  await getButton(wrapper, 'Cancel').trigger('click')
  await flushPromises()
  expect(wrapper.get('.confirm-strip').text()).toContain('Discard the change to this answer?')
  await getButton(wrapper, 'Continue').trigger('click')
  await finish()
  expect(field.element.value).toContain('only.png')
  expect(getButton(wrapper, 'Save change').element.disabled).toBe(false)
})

it('holds the marks even when a sibling tries to send while their comment is uploading', async () => {
  const { wrapper, field, finish } = await opened('list')
  key(field, 'Enter', { ctrlKey: true })
  await flushPromises()
  expect(getButton(wrapper, 'Send marks').element.disabled).toBe(true)
  await finish()
  expect(getButton(wrapper, 'Send marks').element.disabled).toBe(false)
})

it.each(['point', 'steps'] as const)(
  'keeps a %s picture attached while a review point is folded',
  async (kind) => {
    const { wrapper, field, finish, guard } = await opened(kind)
    const toggle = wrapper
      .findAll('.request-point-toggle')
      .find((row) => row.text().startsWith(kind === 'point' ? 'P9 ' : 'P4 '))
    const button = present(toggle, 'point')
    await button.trigger('click')
    expect(button.attributes('aria-expanded')).toBe('false')
    expect(field.isVisible()).toBe(false)
    expect(guard.unsaved.value).toEqual(['answer'])
    expect(guard.recoverable.value).toBe(false)
    await finish()
    await button.trigger('click')
    const restored = wrapper.get<HTMLTextAreaElement>(`textarea[aria-label="${names[kind]}"]`)
    expect(restored.isVisible()).toBe(true)
    expect(restored.element.value).toContain('only.png')
  },
)
