import { h, nextTick, ref, shallowRef } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import InspectorDescription from '@/widgets/work-item-inspector/components/InspectorDescription.vue'
import { provideDraftSpace, useTabDraft } from '@/widgets/work-item-inspector/utils/tabDraft.ts'
import {
  provideDraftGuard,
  useDraftSource,
} from '@/widgets/work-item-inspector/utils/useDraftGuard.ts'

import { updateWorkItemDescription } from '@/shared/api/planningApi.ts'
import { i18n } from '@/shared/i18n/index.ts'

import { getButton, workItemFixture as record, value } from '../fixtures/workItem.ts'
import { noticesSaid } from '../support/noticesSaid.ts'

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  updateWorkItemDescription: vi.fn(),
}))

const reread = vi.fn(() => Promise.resolve())
const item = { ...record('Task', 2), description: 'Current text' }
const draftId = () => item.work_item_id
const renderEmpty = () => null
const failedReply = {
  setup() {
    useDraftSource('reply', () => true, { save: () => false, forget: vi.fn() })
    return renderEmpty
  },
}

function recoverDescription(revision?: string, replyStorageFails = false) {
  const { said, provide } = noticesSaid()
  const space = ref('board')
  const editorKey = ref(0)
  const shown = shallowRef(item)
  let saved!: ReturnType<typeof useTabDraft>
  let guard!: ReturnType<typeof provideDraftGuard>
  const renderEditor = () => [
    h(InspectorDescription, { key: editorKey.value, item: shown.value, writable: true, reread }),
    replyStorageFails ? h(failedReply) : null,
  ]
  const field = {
    setup() {
      saved = useTabDraft(draftId, 'description')
      if (revision === undefined) saved.forget()
      else saved.write({ text: 'My draft', revision })
      return renderEditor
    },
  }
  const renderField = () => h(field)
  const wrapper = mount(
    {
      setup() {
        provideDraftSpace(() => space.value)
        guard = provideDraftGuard()
        return renderField
      },
    },
    { global: { plugins: [i18n], provide } },
  )
  return { wrapper, said, saved, space, shown, editorKey, guard }
}

/** Cancel over typed words, and the answer that drops them. */
async function discard(wrapper: ReturnType<typeof recoverDescription>['wrapper']) {
  await getButton(wrapper, 'Cancel').trigger('click')
  await getButton(wrapper, 'Discard').trigger('click')
}

function failNextDraftWrite() {
  const store = sessionStorage
  const write = vi.fn(store.setItem.bind(store)).mockImplementationOnce(() => {
    throw new DOMException('Storage full', 'QuotaExceededError')
  })
  vi.stubGlobal('sessionStorage', {
    getItem: store.getItem.bind(store),
    removeItem: store.removeItem.bind(store),
    setItem: write,
  })
  return write
}

describe('description draft recovery', () => {
  beforeEach(() => {
    i18n.global.locale.value = 'en'
    vi.mocked(updateWorkItemDescription).mockReset()
  })
  afterEach(() => vi.unstubAllGlobals())

  it.each([
    { path: 'without typing', change: undefined },
    { path: 'after typing', change: 'A separate edit' },
  ])('keeps the previous draft when a regular edit is cancelled $path', async ({ change }) => {
    const { wrapper, saved } = recoverDescription('1')
    await getButton(wrapper, 'Edit description').trigger('click')
    expect(value(wrapper, 'Description')).toBe('Current text')
    if (change !== undefined) await wrapper.get('textarea').setValue(change)
    await getButton(wrapper, 'Cancel').trigger('click')
    // Words nobody typed are not asked about.
    expect(wrapper.find('.confirm-strip').exists()).toBe(change !== undefined)
    if (change !== undefined) await getButton(wrapper, 'Discard').trigger('click')

    expect(saved.read()).toEqual({ text: 'My draft', revision: '1' })
    expect(updateWorkItemDescription).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Current text')
    await getButton(wrapper, 'Edit the draft').trigger('click')
    expect(value(wrapper, 'Description')).toBe('My draft')
    expect(getButton(wrapper, 'Save description').element.disabled).toBe(true)
    wrapper.unmount()
  })

  it.each([
    { path: 'with a previous draft', revision: '1', expected: { text: 'My draft', revision: '1' } },
    { path: 'without a previous draft', revision: undefined, expected: {} },
  ])(
    'discards the autosaved edit when cancelled after pagehide $path',
    async ({ revision, expected }) => {
      const { wrapper, saved } = recoverDescription(revision)
      await getButton(wrapper, 'Edit description').trigger('click')
      await wrapper.get('textarea').setValue('A separate edit')
      window.dispatchEvent(new Event('pagehide'))
      expect(saved.read()).toEqual({ text: 'A separate edit', revision: '2' })
      await wrapper.get('textarea').setValue('A later edit')
      window.dispatchEvent(new Event('pagehide'))
      expect(saved.read()).toEqual({ text: 'A later edit', revision: '2' })

      await discard(wrapper)

      expect(saved.read()).toEqual(expected)
      expect(wrapper.text()).toContain('Current text')
      expect(updateWorkItemDescription).not.toHaveBeenCalled()
      wrapper.unmount()
    },
  )

  it('can restore the editor even when it disappears between the reload prompt and pagehide', async () => {
    const { wrapper, saved, editorKey } = recoverDescription('1')
    await getButton(wrapper, 'Edit description').trigger('click')
    await wrapper.get('textarea').setValue('Just typed')
    const departure = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(departure)
    expect(departure.defaultPrevented).toBe(true)
    editorKey.value += 1
    await nextTick()
    window.dispatchEvent(new Event('pagehide'))
    expect(saved.read()).toEqual({ text: 'Just typed', revision: '2' })
    await getButton(wrapper, 'Edit the draft').trigger('click')
    expect(value(wrapper, 'Description')).toBe('Just typed')
    wrapper.unmount()
  })

  it('restores a displaced draft after staying on the page and cancelling the editor', async () => {
    const { wrapper, saved } = recoverDescription('1')
    await getButton(wrapper, 'Edit description').trigger('click')
    await wrapper.get('textarea').setValue('Interrupted')
    window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
    expect(saved.read().text).toBe('Interrupted')
    await discard(wrapper)
    expect(saved.read()).toEqual({ text: 'My draft', revision: '1' })
    wrapper.unmount()
  })

  it('recovers the current edit in a new editor after pagehide without cancellation', async () => {
    const { wrapper, saved, editorKey } = recoverDescription('1')
    await getButton(wrapper, 'Edit description').trigger('click')
    await wrapper.get('textarea').setValue('A separate edit')
    window.dispatchEvent(new Event('pagehide'))
    editorKey.value += 1
    await nextTick()

    expect(saved.read()).toEqual({ text: 'A separate edit', revision: '2' })
    await getButton(wrapper, 'Edit the draft').trigger('click')
    expect(value(wrapper, 'Description')).toBe('A separate edit')
    expect(getButton(wrapper, 'Save description').element.disabled).toBe(false)
    wrapper.unmount()
  })

  it('restores a previous draft if keeping drafts on departure partially succeeds', async () => {
    const { wrapper, saved, guard } = recoverDescription('1', true)
    await getButton(wrapper, 'Edit description').trigger('click')
    await wrapper.get('textarea').setValue('A separate edit')
    const leave = vi.fn()
    const departure = guard.leave(leave)
    guard.stash()
    expect(guard.storageError.value).toBe(true)
    expect(saved.read()).toEqual({ text: 'A separate edit', revision: '2' })
    guard.keep()
    await departure
    expect(leave).not.toHaveBeenCalled()

    await discard(wrapper)
    expect(saved.read()).toEqual({ text: 'My draft', revision: '1' })
    wrapper.unmount()
  })

  it('keeps a later draft written to storage after this editor autosaved', async () => {
    const { wrapper, saved } = recoverDescription('1')
    await getButton(wrapper, 'Edit description').trigger('click')
    await wrapper.get('textarea').setValue('A separate edit')
    window.dispatchEvent(new Event('pagehide'))
    expect(saved.read()).toEqual({ text: 'A separate edit', revision: '2' })
    saved.write({ text: 'Another editor wrote this', revision: '3' })
    window.dispatchEvent(new Event('pagehide'))
    await discard(wrapper)

    expect(saved.read()).toEqual({ text: 'Another editor wrote this', revision: '3' })
    await getButton(wrapper, 'Edit the draft').trigger('click')
    expect(value(wrapper, 'Description')).toBe('Another editor wrote this')
    wrapper.unmount()
  })

  it('keeps the previous draft when autosave could not write', async () => {
    const { wrapper, saved } = recoverDescription('1')
    await getButton(wrapper, 'Edit description').trigger('click')
    await wrapper.get('textarea').setValue('A separate edit')
    const write = failNextDraftWrite()
    window.dispatchEvent(new Event('pagehide'))
    expect(write).toHaveBeenCalledOnce()
    await discard(wrapper)

    expect(saved.read()).toEqual({ text: 'My draft', revision: '1' })
    expect(wrapper.text()).toContain('Current text')
    wrapper.unmount()
  })

  it('keeps the editor open for retry when cancelling cannot restore the stored draft', async () => {
    const { wrapper, saved } = recoverDescription('1')
    await getButton(wrapper, 'Edit description').trigger('click')
    await wrapper.get('textarea').setValue('A separate edit')
    window.dispatchEvent(new Event('pagehide'))
    const write = failNextDraftWrite()
    await discard(wrapper)
    expect(write).toHaveBeenCalledOnce()

    expect(wrapper.text()).toContain('Could not save the draft in this tab.')
    expect(value(wrapper, 'Description')).toBe('A separate edit')
    expect(saved.read()).toEqual({ text: 'A separate edit', revision: '2' })
    await discard(wrapper)
    expect(saved.read()).toEqual({ text: 'My draft', revision: '1' })
    expect(wrapper.text()).not.toContain('Could not save the draft in this tab.')
    wrapper.unmount()
  })

  it('keeps each space’s draft separate when the editor changes scope', async () => {
    const { wrapper, saved, space } = recoverDescription('1')
    await getButton(wrapper, 'Edit description').trigger('click')
    await wrapper.get('textarea').setValue('A separate edit')
    window.dispatchEvent(new Event('pagehide'))
    expect(saved.read()).toEqual({ text: 'A separate edit', revision: '2' })

    space.value = 'other board'
    saved.write({ text: 'Another space', revision: '1' })
    await nextTick()
    await getButton(wrapper, 'Edit description').trigger('click')
    await wrapper.get('textarea').setValue('A second edit')
    window.dispatchEvent(new Event('pagehide'))
    expect(saved.read()).toEqual({ text: 'A second edit', revision: '2' })
    await discard(wrapper)
    expect(saved.read()).toEqual({ text: 'Another space', revision: '1' })

    space.value = 'board'
    expect(saved.read()).toEqual({ text: 'A separate edit', revision: '2' })
    wrapper.unmount()
  })

  it.each([
    { change: 'a step ticked', text: 'Current text', asked: false },
    { change: 'the text written by another', text: 'Their text', asked: true },
  ])('asks to compare versions only when the text moved: $change', async ({ text, asked }) => {
    vi.mocked(updateWorkItemDescription).mockResolvedValue({ ...item, revision: 4 })
    const { wrapper, shown } = recoverDescription()
    await getButton(wrapper, 'Edit description').trigger('click')
    await wrapper.get('textarea').setValue('My words')
    shown.value = { ...item, revision: 3, description: text }
    await nextTick()
    expect(getButton(wrapper, 'Save description').element.disabled).toBe(asked)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(vi.mocked(updateWorkItemDescription)).toHaveBeenCalledTimes(asked ? 0 : 1)
    wrapper.unmount()
  })

  it('clears the previous draft when explicitly deleted, and the notice brings it back', async () => {
    const { wrapper, said, saved } = recoverDescription('1')
    expect(wrapper.text()).toContain('My draft')
    await getButton(wrapper, 'Delete draft').trigger('click')

    expect(saved.read()).toEqual({})
    expect(wrapper.text()).not.toContain('My draft')
    expect(updateWorkItemDescription).not.toHaveBeenCalled()

    said[0]?.action?.run()
    await nextTick()
    expect(saved.read()).toEqual({ text: 'My draft', revision: '1' })
    expect(wrapper.text()).toContain('My draft')
    wrapper.unmount()
  })

  it.each(['Cancel', 'Escape'])('asks before %s drops what was typed', async (by) => {
    const { wrapper } = recoverDescription()
    await getButton(wrapper, 'Edit description').trigger('click')
    const field = wrapper.get('textarea')
    await field.setValue('My words')
    await (by === 'Escape'
      ? field.trigger('keydown', { key: 'Escape' })
      : getButton(wrapper, 'Cancel').trigger('click'))
    expect(wrapper.get('.confirm-strip').text()).toContain('description')
    expect(value(wrapper, 'Description')).toBe('My words')
    await getButton(wrapper, 'Keep editing').trigger('click')
    expect(wrapper.find('.confirm-strip').exists()).toBe(false)
    expect(value(wrapper, 'Description')).toBe('My words')
    await discard(wrapper)
    expect(wrapper.find('textarea').exists()).toBe(false)
    wrapper.unmount()
  })

  it('clears the previous draft when its resumed edit is cancelled', async () => {
    const { wrapper, saved } = recoverDescription('1')
    await getButton(wrapper, 'Edit the draft').trigger('click')
    expect(value(wrapper, 'Description')).toBe('My draft')
    await wrapper.get('textarea').setValue('Revised draft')
    await discard(wrapper)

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
