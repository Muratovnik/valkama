import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import InspectorDiscussion from '@/widgets/work-item-inspector/components/InspectorDiscussion.vue'
import InspectorOverview from '@/widgets/work-item-inspector/components/InspectorOverview.vue'

import { commentWorkItem, publishWorkItemReport } from '@/shared/api/planningApi.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import { deferred, getButton, workItemFixture } from '../fixtures/workItem.ts'
import { hintOf } from '../support/hint.ts'
import { present } from '../support/present.ts'
import { asRoot } from '../support/threads.ts'

/** The card read again after a write, which the write waits on. */
const reread = vi.fn(() => Promise.resolve())

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  commentWorkItem: vi.fn(),
  publishWorkItemReport: vi.fn(),
}))

const stepA = '00000000-0000-4000-8000-000000000010'
const stepB = '00000000-0000-4000-8000-000000000011'
function itemFixture() {
  const item = workItemFixture('Checklist comments', 1)
  item.checklist = [stepA, stepB].map((id) => ({
    id,
    text: id === stepA ? 'First step' : 'Second step',
    done: false,
    claimed_by: '',
    done_by: '',
    by_previous_holder: false,
  }))
  return item
}
function global() {
  return {
    plugins: [createAppI18n('en')],
  }
}

describe('checklist-linked comments', () => {
  beforeEach(() => {
    vi.mocked(commentWorkItem).mockReset()
    vi.mocked(publishWorkItemReport).mockReset()
  })

  it('opens the composer from the separate step action, focuses it and submits only the stable target id', async () => {
    const item = itemFixture()
    item.checklist.reverse()
    const wrapper = mount(InspectorOverview, {
      attachTo: document.body,
      props: { reread, item, writable: true },
      global: global(),
    })
    const form = wrapper.get('form')
    const scroll = vi.fn()
    Object.defineProperty(form.element, 'scrollIntoView', { value: scroll, configurable: true })
    await wrapper.get('textarea[aria-label="Comment"]').setValue('Existing plain draft')
    // The action names its step, so a row of identical icons stays distinguishable.
    const action = wrapper.get('button[aria-label="Discuss condition “Second step”"]')
    expect(hintOf(action)).toBe('Discuss condition')
    expect(action.element.closest('[role="checkbox"]')).toBeNull()
    expect(action.attributes('type')).toBe('button')
    await action.trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(form.element)
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest', inline: 'nearest' })
    expect(wrapper.get('.step-context').text()).toContain('Second step')
    expect(
      (wrapper.get('textarea[aria-label="Comment"]').element as HTMLTextAreaElement).value,
    ).toBe('Existing plain draft')
    vi.mocked(commentWorkItem).mockResolvedValueOnce()
    await form.trigger('submit')
    await flushPromises()
    expect(commentWorkItem).toHaveBeenCalledExactlyOnceWith({
      intent_id: expect.any(String),
      id: item.work_item_id,
      body: 'Existing plain draft',
      checklist_item_id: stepB,
    })
    expect(wrapper.find('.step-context').exists()).toBe(false)
    wrapper.unmount()
  })

  it('retains the selected context on refresh and failure, without rebinding a removed or renamed step', async () => {
    const item = itemFixture()
    const wrapper = mount(InspectorDiscussion, {
      props: { reread, item, writable: true },
      global: global(),
    })
    await wrapper.vm.discussStep(stepA)
    await wrapper.get('textarea').setValue('Keep this draft')
    const renamed = {
      ...item,
      revision: 2,
      checklist: item.checklist.map((step) => ({ ...step, text: 'Renamed step' })).reverse(),
    }
    await wrapper.setProps({ item: renamed })
    expect(wrapper.get('.step-context').text()).toContain('First step')
    expect(wrapper.get('.step-context').text()).toContain('Condition text has changed')
    vi.mocked(commentWorkItem).mockRejectedValueOnce(new Error('offline'))
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('.step-context').text()).toContain('First step')
    expect((wrapper.get('textarea').element as HTMLTextAreaElement).value).toBe('Keep this draft')
    await wrapper.setProps({
      item: { ...renamed, checklist: renamed.checklist.filter((step) => step.id !== stepA) },
    })
    expect(wrapper.get('.step-context').text()).toContain('Condition has been removed')
    expect(getButton(wrapper, 'Remove condition link').attributes('disabled')).toBeDefined()
    const first = vi.mocked(commentWorkItem).mock.calls[0][0]
    await getButton(wrapper, 'Edit as new').trigger('click')
    await getButton(wrapper, 'Remove condition link').trigger('click')
    vi.mocked(commentWorkItem).mockResolvedValueOnce()
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(commentWorkItem).toHaveBeenLastCalledWith({
      intent_id: expect.any(String),
      id: item.work_item_id,
      body: 'Keep this draft',
    })
    expect(vi.mocked(commentWorkItem).mock.calls[1][0].intent_id).not.toBe(first.intent_id)
    wrapper.unmount()
  })

  it('renders frozen quotes by id after reorder, rename and deletion in read-only scope', async () => {
    const item = itemFixture()
    item.comments = [
      {
        id: 1,
        kind: 'comment',
        ...asRoot,
        author: 'user',
        at: item.created_at,
        body: 'A note',
        report: null,
        checklist_item_id: stepA,
        checklist_item_text: 'First step',
      },
    ]
    item.checklist.reverse()
    const wrapper = mount(InspectorDiscussion, {
      props: { reread, item, writable: false },
      global: global(),
    })
    expect(wrapper.get('blockquote').text()).toBe('ConditionFirst step')
    await wrapper.setProps({
      item: { ...item, checklist: item.checklist.map((step) => ({ ...step, text: 'Changed' })) },
    })
    expect(wrapper.get('blockquote').text()).toBe('Condition text has changedFirst step')
    await wrapper.setProps({ item: { ...item, checklist: [] } })
    expect(wrapper.get('blockquote').text()).toBe('Condition has been removedFirst step')
    expect(wrapper.text()).toContain('A note')
    expect(wrapper.find('form').exists()).toBe(false)
    await wrapper.vm.discussStep(stepA)
    expect(wrapper.find('.step-context').exists()).toBe(false)
    expect(commentWorkItem).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('keeps the outcome draft while a step is discussed and never anchors an outcome', async () => {
    const item = itemFixture()
    const wrapper = mount(InspectorDiscussion, {
      attachTo: document.body,
      props: { reread, item, writable: true },
      global: global(),
    })
    await wrapper.vm.askOutcome({ key: 'done', name: 'Done' })
    await wrapper.get('textarea[aria-label="What was done"]').setValue('Report delivery')
    await wrapper.get('textarea[aria-label="What comes next"]').setValue('Report next')
    await wrapper.vm.discussStep(stepA)
    expect(wrapper.get('.step-context').text()).toContain('First step')
    expect(wrapper.get('textarea[aria-label="What was done"]').isVisible()).toBe(false)
    await wrapper.vm.askOutcome({ key: 'done', name: 'Done' })
    expect(wrapper.get('textarea[aria-label="What was done"]').isVisible()).toBe(true)
    expect(
      (wrapper.get('textarea[aria-label="What was done"]').element as HTMLTextAreaElement).value,
    ).toBe('Report delivery')
    vi.mocked(publishWorkItemReport).mockResolvedValueOnce(item)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(publishWorkItemReport).toHaveBeenCalledExactlyOnceWith({
      id: item.work_item_id,
      report: { done: 'Report delivery', next: 'Report next' },
      make_current: true,
      expected_revision: item.revision,
    })
    expect(commentWorkItem).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('clears the anchor on item change and ignores completion of the previous item request', async () => {
    const item = itemFixture()
    const wrapper = mount(InspectorDiscussion, {
      props: { reread, item, writable: true },
      global: global(),
    })
    await wrapper.vm.discussStep(stepA)
    await wrapper.get('textarea').setValue('First item note')
    const request = deferred<void>()
    vi.mocked(commentWorkItem).mockReturnValueOnce(request.promise)
    await wrapper.get('form').trigger('submit')
    const next = {
      ...item,
      work_item_id: '00000000-0000-4000-8000-000000000321',
      checklist: [present(item.checklist[1], 'second step')],
    }
    await wrapper.setProps({ item: next })
    expect(wrapper.find('.step-context').exists()).toBe(false)
    request.resolve()
    await flushPromises()
    expect(reread).not.toHaveBeenCalled()
    await wrapper.vm.discussStep(stepA)
    expect(wrapper.find('.step-context').exists()).toBe(false)
    await wrapper.vm.discussStep(stepB)
    await wrapper.get('textarea').setValue('Second item note')
    vi.mocked(commentWorkItem).mockResolvedValueOnce()
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(commentWorkItem).toHaveBeenLastCalledWith({
      intent_id: expect.any(String),
      id: next.work_item_id,
      body: 'Second item note',
      checklist_item_id: stepB,
    })
    wrapper.unmount()
  })
})
