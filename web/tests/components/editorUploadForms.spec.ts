/** An unfinished picture holds the whole answer, including a sibling field's shortcut. */
import { defineComponent, h, ref } from 'vue'
import type { VNode } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import InspectorDescription from '@/widgets/work-item-inspector/components/InspectorDescription.vue'
import InspectorDiscussion from '@/widgets/work-item-inspector/components/InspectorDiscussion.vue'
import InspectorOutcomeForm from '@/widgets/work-item-inspector/components/InspectorOutcomeForm.vue'
import { provideDraftGuard } from '@/widgets/work-item-inspector/utils/useDraftGuard.ts'

import ReplyComposer from '@/features/discussion-thread/components/ReplyComposer.vue'

import { updateWorkItemDescription } from '@/shared/api/planningApi.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'
import { provideEditorImages } from '@/shared/ui/useEditorImages.ts'

import { deferred, getButton, workItemFixture } from '../fixtures/workItem.ts'

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  updateWorkItemDescription: vi.fn(),
}))

function host(render: () => VNode) {
  const upload = deferred<{ path: string }>()
  const keep = vi.fn(() => upload.promise)
  let guard!: ReturnType<typeof provideDraftGuard>
  const wrapper = mount(
    defineComponent({
      setup() {
        provideEditorImages(keep)
        guard = provideDraftGuard()
        return render
      },
    }),
    { attachTo: document.body, global: { plugins: [createAppI18n('en')] } },
  )
  const paste = () => {
    const data = new DataTransfer()
    data.items.add(
      new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10])], 'draft.png', {
        type: 'image/png',
      }),
    )
    wrapper
      .get('textarea')
      .element.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
      )
  }
  const complete = async () => {
    upload.resolve({ path: `/api/images/${'a'.repeat(64)}` })
    await flushPromises()
  }
  return { wrapper, paste, complete, keep, guard, upload }
}

type Editor = 'comment' | 'description' | 'outcome'

const closing = { key: 'done', name: 'Done' }

async function writing(editor: Editor) {
  const writable = ref(true)
  const item = workItemFixture('Task', 1)
  const reread = vi.fn(async () => {})
  const render = () => {
    const props = { item, reread, writable: writable.value }
    return editor === 'description' ? h(InspectorDescription, props) : h(InspectorDiscussion, props)
  }
  const form = host(render)
  if (editor === 'description') await getButton(form.wrapper, 'Add description').trigger('click')
  if (editor === 'outcome')
    await form.wrapper.getComponent(InspectorDiscussion).vm.askOutcome(closing)
  return { ...form, writable }
}

it.each(['comment', 'description', 'outcome'] as const)(
  'keeps the pending %s image while a second card action temporarily locks writes',
  async (editor) => {
    const { wrapper, guard, paste, complete, writable } = await writing(editor)
    try {
      paste()
      await flushPromises()
      expect(guard.unsaved.value).toEqual([editor])
      expect(guard.recoverable.value).toBe(false)
      writable.value = false
      await flushPromises()
      await complete()
      writable.value = true
      await flushPromises()
      expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toContain('draft.png')
    } finally {
      wrapper.unmount()
    }
  },
)

it('keeps an unfinished description out of recoverable drafts until the picture is written', async () => {
  const { wrapper, guard, paste, complete } = await writing('description')
  try {
    await wrapper.get('textarea').setValue('My words')
    expect(guard.recoverable.value).toBe(true)
    paste()
    await flushPromises()
    expect(guard.recoverable.value).toBe(false)
    await complete()
    expect(guard.recoverable.value).toBe(true)
    expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toContain('My words')
  } finally {
    wrapper.unmount()
  }
})

it('returns an unfinished outcome to the same editor even when the image was its only content', async () => {
  const { wrapper, paste, complete } = await writing('outcome')
  try {
    paste()
    await flushPromises()
    await getButton(wrapper, 'Back to comment').trigger('click')
    await wrapper.get('.discussion-form textarea').setValue('My comment')
    await complete()
    await getButton(wrapper, 'Back to the unsent outcome').trigger('click')
    expect(wrapper.get<HTMLTextAreaElement>('.closing-form textarea').element.value).toContain(
      'draft.png',
    )
    await getButton(wrapper, 'Back to comment').trigger('click')
    expect(wrapper.get<HTMLTextAreaElement>('.discussion-form textarea').element.value).toBe(
      'My comment',
    )
  } finally {
    wrapper.unmount()
  }
})

it('keeps a comment picture in its original field while a close asks for an outcome', async () => {
  const { wrapper, paste, complete } = await writing('comment')
  try {
    paste()
    await flushPromises()
    await wrapper.getComponent(InspectorDiscussion).vm.askOutcome(closing)
    await complete()
    expect(wrapper.get<HTMLTextAreaElement>('.closing-form textarea').element.value).toBe('')
    await getButton(wrapper, 'Back to comment').trigger('click')
    expect(wrapper.get<HTMLTextAreaElement>('.discussion-form textarea').element.value).toContain(
      'draft.png',
    )
  } finally {
    wrapper.unmount()
  }
})

it('brings a comment upload failure back to its own field after viewing the outcome', async () => {
  const { wrapper, paste, upload, guard } = await writing('comment')
  try {
    paste()
    await flushPromises()
    await wrapper.getComponent(InspectorDiscussion).vm.askOutcome(closing)
    upload.reject(new Error('offline'))
    await flushPromises()
    await getButton(wrapper, 'Back to comment').trigger('click')
    expect(wrapper.get('.discussion-form [role="alert"]').text()).toContain(
      'The picture could not be attached',
    )
    expect(guard.unsaved.value).toEqual([])
  } finally {
    wrapper.unmount()
  }
})

const forms = [
  {
    name: 'reply',
    render: (submit: () => void) =>
      h(ReplyComposer, {
        error: '',
        pending: false,
        text: 'A reply',
        mark: false,
        onSubmit: submit,
      }),
  },
  {
    name: 'outcome',
    render: (submit: () => void) =>
      h(InspectorOutcomeForm, {
        closing: 'Done',
        error: '',
        pending: false,
        modelValue: 'The result',
        suggest: async () => [],
        onSubmit: submit,
      }),
  },
]

it.each(forms)(
  'holds the $name button and every editor while a picture is pending',
  async (form) => {
    const submitted = vi.fn()
    const render = () => form.render(submitted)
    const { wrapper, paste, complete, keep } = host(render)
    paste()
    await flushPromises()
    expect(keep).toHaveBeenCalledOnce()
    const button = wrapper.get<HTMLButtonElement>('button[type="submit"]')
    expect(button.element.disabled).toBe(true)
    for (const field of wrapper.findAll('textarea')) {
      expect(field.element.disabled).toBe(false)
      await field.trigger('keydown', { key: 'Enter', ctrlKey: true })
    }
    await wrapper.get('form').trigger('submit')
    expect(submitted).not.toHaveBeenCalled()
    await complete()
    expect(button.element.disabled).toBe(false)
    await wrapper.get('form').trigger('submit')
    expect(submitted).toHaveBeenCalledOnce()
    wrapper.unmount()
  },
)

it('waits for a description picture and cancels its insertion when that editor closes', async () => {
  vi.mocked(updateWorkItemDescription).mockReset()
  const item = workItemFixture('Task', 1)
  const reread = vi.fn(async () => {})
  const render = () => h(InspectorDescription, { item, writable: true, reread })
  const { wrapper, paste, complete } = host(render)
  await wrapper.get('button[aria-label="Add description"]').trigger('click')
  await wrapper.get('textarea').setValue('Unsent description')
  paste()
  await flushPromises()
  expect(getButton(wrapper, 'Save description').element.disabled).toBe(true)
  await wrapper.get('form').trigger('submit')
  expect(updateWorkItemDescription).not.toHaveBeenCalled()
  await getButton(wrapper, 'Cancel').trigger('click')
  await getButton(wrapper, 'Discard').trigger('click')
  await complete()
  await wrapper.get('button[aria-label="Add description"]').trigger('click')
  expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
  expect(getButton(wrapper, 'Save description').element.disabled).toBe(false)
  expect(updateWorkItemDescription).not.toHaveBeenCalled()
  wrapper.unmount()
})
