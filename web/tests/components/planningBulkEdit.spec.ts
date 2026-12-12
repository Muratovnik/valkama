import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import PlanningBulkEdit from '@/pages/planning/PlanningBulkEdit.vue'

import { fetchWorkItem, updateReviewedField } from '@/shared/api/planningApi.ts'
import { messages } from '@/shared/i18n/index.ts'
import VTextInput from '@/shared/ui/VTextInput.vue'

import { getButton, workItemFixture } from '../fixtures/workItem.ts'

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  updateReviewedField: vi.fn(),
  fetchWorkItem: vi.fn(),
}))

it('previews explicit local rows, keeps partial results and reviews one fresh revision before retry', async () => {
  const first = workItemFixture('First task', 2)
  const second = {
    ...first,
    title: 'Second task',
    reference: 'QA-321',
    work_item_id: '00000000-0000-4000-8000-000000000321',
  }
  const foreign = {
    ...first,
    reference: 'ABC-1',
    title: 'Foreign',
    other_space: { key: 'ABC', name: 'Other' },
    work_item_id: '00000000-0000-4000-8000-000000000001',
  }
  const space = { space_key: 'QA', data_scope_id: '11111111-1111-4111-8111-111111111111' }
  const wrapper = mount(PlanningBulkEdit, {
    props: { space, items: [first, second, foreign] },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', messages })],
      stubs: { teleport: true },
    },
    attachTo: document.body,
  })
  try {
    expect(wrapper.findAll('input[type=checkbox]')).toHaveLength(2)
    wrapper.getComponent(VTextInput).vm.$emit('update:modelValue', 'review')
    const boxes = wrapper.findAll<HTMLInputElement>('input[type=checkbox]')
    boxes[0]?.element.click()
    await wrapper.vm.$nextTick()
    const clear = wrapper
      .findAll('button')
      .find((button) => button.text() === messages.en.workItem.bulk.clear)
    if (!clear) throw new Error('No clear selection button')
    await clear.trigger('click')
    await boxes[1]?.trigger('click', { shiftKey: true })
    expect(boxes.map((box) => box.element.checked)).toEqual([false, true])
    await getButton(wrapper, 'Select shown (2)').trigger('click')
    await getButton(wrapper, 'Preview (2)').trigger('click')
    expect(wrapper.findAll('.bulk-preview')).toHaveLength(2)
    expect(wrapper.text()).not.toContain('ABC-1')
    expect(updateReviewedField).not.toHaveBeenCalled()
    vi.mocked(updateReviewedField)
      .mockResolvedValueOnce({ ...first, revision: 3, labels: ['review'] })
      .mockRejectedValueOnce(new Error('Conflict'))
    await getButton(wrapper, 'Apply (2)').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Saved')
    expect(updateReviewedField).toHaveBeenNthCalledWith(
      2,
      second.work_item_id,
      2,
      'add_label',
      'review',
    )
    vi.mocked(fetchWorkItem).mockResolvedValue({ ...second, revision: 4, labels: ['agent-label'] })
    await getButton(wrapper, 'Read current version').trigger('click')
    await flushPromises()
    expect(fetchWorkItem).toHaveBeenCalledWith(second.reference, space)
    expect(wrapper.text()).toContain('agent-label → agent-label, review')
    expect(updateReviewedField).toHaveBeenCalledTimes(2)
    vi.mocked(updateReviewedField).mockResolvedValueOnce({
      ...second,
      revision: 5,
      labels: ['agent-label', 'review'],
    })
    await getButton(wrapper, 'Apply to this task').trigger('click')
    await flushPromises()
    expect(updateReviewedField).toHaveBeenNthCalledWith(
      3,
      second.work_item_id,
      4,
      'add_label',
      'review',
    )
    expect(wrapper.get('.bulk-rows').text().match(/Saved/gu)).toHaveLength(2)
  } finally {
    wrapper.unmount()
  }
})
