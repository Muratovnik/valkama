import { h } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import InspectorDescription from '@/widgets/work-item-inspector/components/InspectorDescription.vue'
import { provideDraftSpace, useTabDraft } from '@/widgets/work-item-inspector/utils/tabDraft.ts'
import { provideDraftGuard } from '@/widgets/work-item-inspector/utils/useDraftGuard.ts'

import { updateWorkItemDescription } from '@/shared/api/planningApi.ts'
import { i18n } from '@/shared/i18n/index.ts'

import { getButton, workItemFixture as record, value } from '../fixtures/workItem.ts'

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  updateWorkItemDescription: vi.fn(),
}))

const draftSpace = () => 'board'
const reread = vi.fn(() => Promise.resolve())
const item = { ...record('Task', 2), description: 'Current text' }
const draftId = () => item.work_item_id
const renderEditor = () => h(InspectorDescription, { item, writable: true, reread })

function recoverDescription(revision: string) {
  let saved!: ReturnType<typeof useTabDraft>
  const field = {
    setup() {
      saved = useTabDraft(draftId, 'description')
      saved.write({ text: 'My draft', revision })
      return renderEditor
    },
  }
  const renderField = () => h(field)
  const wrapper = mount(
    {
      setup() {
        provideDraftSpace(draftSpace)
        provideDraftGuard()
        return renderField
      },
    },
    { global: { plugins: [i18n] } },
  )
  return { wrapper, saved }
}

describe('description draft recovery', () => {
  beforeEach(() => {
    i18n.global.locale.value = 'en'
    vi.mocked(updateWorkItemDescription).mockReset()
  })

  it.each([
    { path: 'without typing', change: undefined },
    { path: 'after typing', change: 'A separate edit' },
  ])('keeps the previous draft when a regular edit is cancelled $path', async ({ change }) => {
    const { wrapper, saved } = recoverDescription('1')
    await getButton(wrapper, 'Edit description').trigger('click')
    expect(value(wrapper, 'Description')).toBe('Current text')
    if (change !== undefined) await wrapper.get('textarea').setValue(change)
    await getButton(wrapper, 'Cancel').trigger('click')

    expect(saved.read()).toEqual({ text: 'My draft', revision: '1' })
    expect(updateWorkItemDescription).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Current text')
    await getButton(wrapper, 'Edit the draft').trigger('click')
    expect(value(wrapper, 'Description')).toBe('My draft')
    expect(getButton(wrapper, 'Save description').element.disabled).toBe(true)
    wrapper.unmount()
  })

  it('clears the previous draft when explicitly deleted', async () => {
    const { wrapper, saved } = recoverDescription('1')
    expect(wrapper.text()).toContain('My draft')
    await getButton(wrapper, 'Delete draft').trigger('click')

    expect(saved.read()).toEqual({})
    expect(wrapper.text()).not.toContain('My draft')
    expect(updateWorkItemDescription).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('clears the previous draft when its resumed edit is cancelled', async () => {
    const { wrapper, saved } = recoverDescription('1')
    await getButton(wrapper, 'Edit the draft').trigger('click')
    expect(value(wrapper, 'Description')).toBe('My draft')
    await wrapper.get('textarea').setValue('Revised draft')
    await getButton(wrapper, 'Cancel').trigger('click')

    expect(saved.read()).toEqual({})
    expect(wrapper.text()).not.toContain('My draft')
    expect(updateWorkItemDescription).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('saves a regular edit against the current revision and clears the previous draft', async () => {
    const { wrapper, saved } = recoverDescription('1')
    await getButton(wrapper, 'Edit description').trigger('click')
    const editor = wrapper.get('textarea')
    await editor.setValue('A separate edit')
    vi.mocked(updateWorkItemDescription).mockResolvedValueOnce({ ...item, revision: 3 })
    await editor.trigger('keydown', { key: 'Enter', ctrlKey: true })
    await flushPromises()

    expect(updateWorkItemDescription).toHaveBeenCalledExactlyOnceWith({
      id: item.work_item_id,
      description: 'A separate edit',
      expected_revision: 2,
    })
    expect(saved.read()).toEqual({})
    wrapper.unmount()
  })

  it.each(['1', '02', 'invalid', ''])(
    'keeps restored text from revision "%s" behind the comparison until confirmed',
    async (revision) => {
      const { wrapper, saved } = recoverDescription(revision)
      await getButton(wrapper, 'Edit the draft').trigger('click')
      expect(value(wrapper, 'Description')).toBe('My draft')
      const editor = wrapper.get('textarea')
      await editor.setValue('Revised draft')
      window.dispatchEvent(new Event('pagehide'))
      expect(saved.read()).toEqual({ text: 'Revised draft', revision })
      expect(getButton(wrapper, 'Save description').element.disabled).toBe(true)
      await editor.trigger('keydown', { key: 'Enter', ctrlKey: true })
      await wrapper.get('form').trigger('submit')
      expect(updateWorkItemDescription).not.toHaveBeenCalled()
      expect(wrapper.text()).toContain(item.description)
      await getButton(wrapper, 'I have compared the current text').trigger('click')
      vi.mocked(updateWorkItemDescription).mockResolvedValueOnce({ ...item, revision: 3 })
      await editor.trigger('keydown', { key: 'Enter', ctrlKey: true })
      await flushPromises()
      expect(updateWorkItemDescription).toHaveBeenCalledExactlyOnceWith({
        id: item.work_item_id,
        description: 'Revised draft',
        expected_revision: 2,
      })
      expect(saved.read()).toEqual({})
      wrapper.unmount()
    },
  )

  it('allows a current draft and keeps it when the write fails', async () => {
    const { wrapper, saved } = recoverDescription('2')
    await getButton(wrapper, 'Edit the draft').trigger('click')
    expect(getButton(wrapper, 'Save description').element.disabled).toBe(false)
    vi.mocked(updateWorkItemDescription).mockRejectedValueOnce(new Error('offline'))
    await wrapper.get('textarea').trigger('keydown', { key: 'Enter', ctrlKey: true })
    await flushPromises()
    expect(updateWorkItemDescription).toHaveBeenCalledTimes(1)
    expect(value(wrapper, 'Description')).toBe('My draft')
    expect(saved.read()).toEqual({ text: 'My draft', revision: '2' })
    saved.forget()
    wrapper.unmount()
  })
})
