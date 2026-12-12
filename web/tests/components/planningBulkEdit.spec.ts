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
    await getButton(wrapper, 'Select all matches (2)').trigger('click')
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

it.each([
  {
    locale: 'en',
    title: 'Bulk edit tasks',
    showing: 'Showing 50 of 51',
    selected: 'Selected: 51',
    more: 'Show more (1)',
    select: 'Select all matches (51)',
    preview: 'Preview (51)',
    back: 'Edit selection',
  },
  {
    locale: 'ru',
    title: 'Массовое редактирование задач',
    showing: 'Показано 50 из 51',
    selected: 'Выбрано: 51',
    more: 'Показать ещё (1)',
    select: 'Выбрать все совпадения (51)',
    preview: 'Предпросмотр (51)',
    back: 'Изменить выбор',
  },
])('names the full selection and previews the hidden match in $locale', async (words) => {
  vi.mocked(updateReviewedField).mockClear()
  const first = workItemFixture('Task', 2)
  const items = Array.from({ length: 51 }, (_, index) => {
    const number = 321 + index
    return {
      ...first,
      reference: `QA-${number}`,
      title: `Task ${number}`,
      work_item_id: `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`,
    }
  })
  const wrapper = mount(PlanningBulkEdit, {
    props: {
      items: [...items, { ...first, reference: 'OTHER-1', title: 'Outside this space' }],
      space: { space_key: 'QA', data_scope_id: '11111111-1111-4111-8111-111111111111' },
    },
    global: {
      plugins: [createI18n({ legacy: false, locale: words.locale, messages })],
      stubs: { teleport: true },
    },
    attachTo: document.body,
  })
  try {
    const checks = () => wrapper.findAll('input[type=checkbox]')
    expect(wrapper.text()).toContain(words.title)
    expect(wrapper.get('[role=status]').text()).toContain(words.showing)
    expect(checks()).toHaveLength(50)
    expect(wrapper.get('.bulk-tools').text()).toContain(words.more)

    await getButton(wrapper, words.select).trigger('click')
    expect(wrapper.get('[role=status]').text()).toContain(words.selected)
    await wrapper.getComponent(VTextInput).get('input').setValue('review')
    await getButton(wrapper, words.preview).trigger('click')
    expect(wrapper.findAll('.bulk-preview')).toHaveLength(51)
    expect(wrapper.get('.bulk-rows').text()).toContain('QA-371')
    expect(wrapper.get('.bulk-rows').text()).not.toContain('OTHER-1')
    expect(updateReviewedField).not.toHaveBeenCalled()

    await getButton(wrapper, words.back).trigger('click')
    await getButton(wrapper, words.more).trigger('click')
    expect(checks()).toHaveLength(51)
  } finally {
    wrapper.unmount()
  }
})
