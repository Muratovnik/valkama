/** An unfinished picture holds the whole answer, including a sibling field's shortcut. */
import { defineComponent, h } from 'vue'
import type { VNode } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import InspectorDescription from '@/widgets/work-item-inspector/components/InspectorDescription.vue'
import InspectorOutcomeForm from '@/widgets/work-item-inspector/components/InspectorOutcomeForm.vue'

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
  const wrapper = mount(
    defineComponent({
      setup() {
        provideEditorImages(keep)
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
  return { wrapper, paste, complete, keep }
}

const forms = [
  {
    name: 'reply',
    render: (submit: () => void) =>
      h(ReplyComposer, {
        canMark: false,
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
        done: 'The result',
        next: 'Nothing remains',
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
  await complete()
  await wrapper.get('button[aria-label="Add description"]').trigger('click')
  expect(wrapper.get<HTMLTextAreaElement>('textarea').element.value).toBe('')
  expect(getButton(wrapper, 'Save description').element.disabled).toBe(false)
  expect(updateWorkItemDescription).not.toHaveBeenCalled()
  wrapper.unmount()
})
