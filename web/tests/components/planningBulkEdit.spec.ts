import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, expect, it, vi } from 'vitest'

import PlanningBulkEdit from '@/pages/planning/PlanningBulkEdit.vue'

import { EMPTY_WORK_FILTER } from '@/entities/work-item/utils/workFilter.ts'

import { fetchWorkItem, updateReviewedFields } from '@/shared/api/planningApi.ts'
import { messages } from '@/shared/i18n/index.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

import { deferred, getButton, workItemFixture } from '../fixtures/workItem.ts'
import { labelField, typeLabel } from '../support/bulkLabels.ts'

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  updateReviewedFields: vi.fn(),
  fetchWorkItem: vi.fn(),
}))

beforeEach(() => localStorage.clear())

function mountList(items: InstanceType<typeof PlanningBulkEdit>['$props']['items']) {
  return mount(PlanningBulkEdit, {
    props: {
      space: { space_key: 'QA', data_scope_id: '11111111-1111-4111-8111-111111111111' },
      items,
    },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', messages })],
      stubs: { teleport: true },
    },
    attachTo: document.body,
  })
}

it('uses the filtered board selection, preserves reviewed revisions and clears on a new filter', async () => {
  const first = workItemFixture('Select this task', 2)
  const same = { ...first, reference: 'QA-321', work_item_id: 'same', labels: ['review'] }
  const foreign = {
    ...first,
    reference: 'ABC-1',
    work_item_id: 'away',
    other_space: { key: 'ABC' },
  }
  const wrapper = mount(PlanningBulkEdit, {
    props: {
      space: { space_key: 'QA', data_scope_id: '11111111-1111-4111-8111-111111111111' },
      items: [first, same, foreign],
      boardFilter: EMPTY_WORK_FILTER,
      matches: 3,
    },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', messages })],
      stubs: { teleport: true },
    },
    attachTo: document.body,
  })
  vi.mocked(updateReviewedFields).mockClear().mockRejectedValueOnce(new Error('Conflict'))
  const click = (name: string) => getButton(wrapper, name).trigger('click')
  try {
    expect(wrapper.text()).toContain('Editable: 2 of 3')
    await click('Open matches (2)')
    expect(wrapper.text()).toContain('Selected: 2')
    await wrapper.setProps({
      boardFilter: { ...EMPTY_WORK_FILTER, text: 'Select' },
      items: [first],
      matches: 1,
    })
    expect(wrapper.text()).toContain('Selection cleared')
    expect(getButton(wrapper, 'Choose action (0)').attributes('disabled')).toBeDefined()
    await wrapper.setProps({ boardFilter: EMPTY_WORK_FILTER, items: [first, same], matches: 2 })
    expect(wrapper.text()).toContain('Selected: 0')
    await click('Open matches (2)')
    await wrapper.setProps({ items: [first, { ...same, revision: 5, labels: [] }] })
    await click('Choose action (2)')
    await typeLabel(wrapper, 'review')
    await click('Preview (2)')
    expect(wrapper.get('[role=dialog]').text()).toContain('Selected: 2')
    expect(wrapper.text()).toContain('The task changed.')
    expect(getButton(wrapper, 'Apply (1)').exists()).toBe(true)
    vi.mocked(fetchWorkItem).mockResolvedValueOnce({ ...same, revision: 5, labels: [] })
    await click('Read current version')
    await flushPromises()
    expect(getButton(wrapper, 'Apply (2)').exists()).toBe(true)
    await wrapper.setProps({ items: [first, { ...same, revision: 6 }] })
    expect(wrapper.text()).toContain('The task changed.')
    vi.mocked(fetchWorkItem).mockResolvedValueOnce({ ...same, revision: 6 })
    await click('Read current version')
    await flushPromises()
    expect(wrapper.text()).toContain('Already set')
    expect(updateReviewedFields).not.toHaveBeenCalled()
    await click('Apply (1)')
    await flushPromises()
    expect(updateReviewedFields).toHaveBeenCalledExactlyOnceWith(first.work_item_id, 2, {
      labels_add: ['review'],
    })
    expect(getButton(wrapper, 'Read current version').exists()).toBe(true)
  } finally {
    wrapper.unmount()
    vi.mocked(updateReviewedFields).mockReset()
  }
})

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
  const wrapper = mountList([first, second, foreign])
  try {
    expect(wrapper.findAll('input[type=checkbox]')).toHaveLength(2)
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
    await getButton(wrapper, 'Replace with open matches (2)').trigger('click')
    await getButton(wrapper, 'Choose action (2)').trigger('click')
    await typeLabel(wrapper, 'review')
    await getButton(wrapper, 'Preview (2)').trigger('click')
    expect(wrapper.findAll('.bulk-preview')).toHaveLength(2)
    expect(wrapper.text()).not.toContain('ABC-1')
    expect(updateReviewedFields).not.toHaveBeenCalled()
    vi.mocked(updateReviewedFields)
      .mockResolvedValueOnce({ ...first, revision: 3, labels: ['review'] })
      .mockRejectedValueOnce(new Error('Conflict'))
    await getButton(wrapper, 'Apply (2)').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Saved')
    const undos = () => wrapper.findAll('button').filter((button) => button.text() === 'Undo')
    expect(undos()).toHaveLength(1)
    expect(updateReviewedFields).toHaveBeenNthCalledWith(2, second.work_item_id, 2, {
      labels_add: ['review'],
    })
    vi.mocked(fetchWorkItem).mockResolvedValue({ ...second, revision: 4, labels: ['agent-label'] })
    await getButton(wrapper, 'Read current version').trigger('click')
    await flushPromises()
    expect(fetchWorkItem).toHaveBeenCalledWith(second.reference, space)
    expect(wrapper.text()).toContain('Labels: "agent-label" → "agent-label", "review"')
    expect(updateReviewedFields).toHaveBeenCalledTimes(2)
    vi.mocked(updateReviewedFields).mockResolvedValueOnce({
      ...second,
      revision: 5,
      labels: ['agent-label', 'review'],
    })
    await getButton(wrapper, 'Apply to this task').trigger('click')
    await flushPromises()
    expect(updateReviewedFields).toHaveBeenNthCalledWith(3, second.work_item_id, 4, {
      labels_add: ['review'],
    })
    expect(wrapper.get('.bulk-rows').text().match(/Saved/gu)).toHaveLength(2)
    const pending = deferred<typeof first>()
    vi.mocked(fetchWorkItem).mockResolvedValueOnce({ ...first, revision: 3, labels: ['review'] })
    vi.mocked(updateReviewedFields).mockReturnValueOnce(pending.promise)
    const restore = getButton(wrapper, 'Undo')
    await Promise.all([restore.trigger('click'), restore.trigger('click')])
    await flushPromises()
    expect(updateReviewedFields).toHaveBeenCalledTimes(4)
    expect(updateReviewedFields).toHaveBeenLastCalledWith(first.work_item_id, 3, {
      labels_remove: ['review'],
    })
    pending.resolve({ ...first, revision: 4 })
    await flushPromises()
    expect(undos()).toHaveLength(1)
    // The answer is lost: the row offers the same return again, and a later label stays.
    const later = { ...second, revision: 6, labels: ['agent-label', 'later', 'review'] }
    vi.mocked(fetchWorkItem).mockResolvedValue(later)
    vi.mocked(updateReviewedFields).mockRejectedValueOnce(new Error('Lost response'))
    await getButton(wrapper, 'Undo').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Could not confirm the undo')
    vi.mocked(updateReviewedFields).mockResolvedValueOnce({
      ...later,
      revision: 7,
      labels: ['agent-label', 'later'],
    })
    await getButton(wrapper, 'Undo').trigger('click')
    await flushPromises()
    expect(updateReviewedFields).toHaveBeenLastCalledWith(second.work_item_id, 6, {
      labels_remove: ['review'],
    })
    expect(undos()).toHaveLength(0)
    expect(wrapper.text()).not.toContain('Apply to this task')
  } finally {
    wrapper.unmount()
  }
})

it('writes the labels and the priority of a task at once and takes both back alone', async () => {
  const first = { ...workItemFixture('Task', 7), labels: ['review', 'keep'] }
  const after = { ...first, revision: 8, priority: 'low' as const, labels: ['keep', 'ready'] }
  const same = {
    ...after,
    reference: 'QA-321',
    work_item_id: '00000000-0000-4000-8000-000000000321',
  }
  vi.mocked(updateReviewedFields).mockReset().mockResolvedValueOnce(after)
  const wrapper = mountList([first, same])
  try {
    await getButton(wrapper, 'Replace with open matches (2)').trigger('click')
    await getButton(wrapper, 'Choose action (2)').trigger('click')
    await flushPromises()
    // The words typed as the step opens are a label: its first field has the focus.
    expect(document.activeElement).toBe(labelField(wrapper, 'Add labels').element)
    expect(getButton(wrapper, 'Preview (2)').attributes('disabled')).toBeDefined()
    await typeLabel(wrapper, 'ready')
    // Only a label the tasks carry can come off them, so other words choose nothing.
    await typeLabel(wrapper, 'unknown', 'Remove labels')
    await typeLabel(wrapper, 'review', 'Remove labels')
    wrapper.getComponent(ChoiceSelect).vm.$emit('update:modelValue', 'low')
    await getButton(wrapper, 'Preview (2)').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('[data-bulk-plan] p').map((line) => line.text())).toEqual([
      'Add the label “ready”: 1 task',
      'Remove the label “review”: 1 task',
      'Priority “Low”: 1 task',
      'Already set: 1 task',
    ])
    await getButton(wrapper, 'Apply (1)').trigger('click')
    await flushPromises()
    expect(updateReviewedFields).toHaveBeenCalledExactlyOnceWith(first.work_item_id, 7, {
      labels_add: ['ready'],
      labels_remove: ['review'],
      priority: 'low',
    })
    expect(getButton(wrapper, 'Undo all (1)').exists()).toBe(true)
    vi.mocked(fetchWorkItem).mockResolvedValueOnce(after)
    vi.mocked(updateReviewedFields).mockResolvedValueOnce({ ...first, revision: 9 })
    await getButton(wrapper, 'Undo').trigger('click')
    await flushPromises()
    expect(updateReviewedFields).toHaveBeenLastCalledWith(first.work_item_id, 8, {
      labels_add: ['review'],
      labels_remove: ['ready'],
      priority: first.priority,
    })
    expect(wrapper.text()).toContain('Undone')
    expect(wrapper.findAll('button').map((button) => button.text())).not.toContain('Undo')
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
    action: 'Choose action (51)',
    select: 'Replace with open matches (51)',
    preview: 'Preview (51)',
    back: 'Edit selection',
    label: 'Add labels',
  },
  {
    locale: 'ru',
    title: 'Массовое редактирование задач',
    showing: 'Показано 50 из 51',
    selected: 'Выбрано: 51',
    more: 'Показать ещё (1)',
    action: 'К действию (51)',
    select: 'Заменить на открытые по фильтру (51)',
    preview: 'Предпросмотр (51)',
    back: 'Изменить выбор',
    label: 'Добавить метки',
  },
])('names the full selection and previews the hidden match in $locale', async (words) => {
  vi.mocked(updateReviewedFields).mockClear()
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
    await getButton(wrapper, words.action).trigger('click')
    await typeLabel(wrapper, 'review', words.label)
    await getButton(wrapper, words.preview).trigger('click')
    expect(wrapper.findAll('.bulk-preview')).toHaveLength(51)
    expect(wrapper.get('.bulk-rows').text()).toContain('QA-371')
    expect(wrapper.get('.bulk-rows').text()).not.toContain('OTHER-1')
    expect(updateReviewedFields).not.toHaveBeenCalled()

    await getButton(wrapper, words.back).trigger('click')
    await getButton(wrapper, words.more).trigger('click')
    expect(checks()).toHaveLength(51)
  } finally {
    wrapper.unmount()
  }
})

it('replaces hidden selections without following later matches or writing unchanged rows', async () => {
  const first = workItemFixture('Task', 2)
  const items = Array.from({ length: 53 }, (_, index) => ({
    ...first,
    reference: `QA-${index + 1}`,
    title: index >= 50 ? 'Target' : 'Other',
    labels: index === 52 ? ['review'] : [],
    work_item_id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
  }))
  vi.mocked(updateReviewedFields).mockClear()
  const wrapper = mountList(items)
  try {
    const click = (name: string) => getButton(wrapper, name).trigger('click')
    const search = wrapper.getComponent(VTextInput).get('input')
    await click('Replace with open matches (53)')
    expect(wrapper.get('[role=status]').text()).toContain('Hidden selection: 3')
    await click('Deselect hidden (3)')
    expect(wrapper.get('[role=status]').text()).toContain('Selected: 50')
    await click('Replace with open matches (53)')
    await click('Select only open shown (50)')
    expect(wrapper.get('[role=status]').text()).toContain('Selected: 50')
    await click('Show more (3)')
    await search.setValue('no such task')
    expect(getButton(wrapper, 'Replace with open matches (0)').attributes('disabled')).toBeDefined()
    await search.setValue('Target')
    expect(wrapper.get('[role=status]').text()).toContain('Hidden selection: 50')
    await click('Replace with open matches (3)')
    await wrapper.setProps({ items: [{ ...items[0], title: 'Target' }, ...items.slice(1)] })
    expect(wrapper.get('[role=status]').text()).toContain('Showing 4 of 4')
    expect(wrapper.get('[role=status]').text()).toContain('Selected: 3')
    await search.setValue('')
    expect(wrapper.get('[role=status]').text()).toContain('Hidden selection: 3')
    await click('Choose action (3)')
    await typeLabel(wrapper, 'review')
    await click('Preview (3)')
    expect(wrapper.findAll('.bulk-preview strong').map((ref) => ref.text())).toEqual([
      'QA-51',
      'QA-52',
      'QA-53',
    ])
    expect(updateReviewedFields).not.toHaveBeenCalled()
    const pending = deferred<typeof first>()
    vi.mocked(updateReviewedFields)
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ ...items[51], revision: 3, labels: ['review'] })
    await click('Apply (2)')
    await click('Pause after this task')
    pending.reject(new Error('Lost response'))
    await flushPromises()
    expect(updateReviewedFields).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('Could not confirm the change.')
    expect(wrapper.text()).toContain('Ready to apply')
    expect(wrapper.text()).toContain('Already set')
    vi.mocked(fetchWorkItem).mockResolvedValueOnce({ ...items[50], revision: 5 })
    await click('Read current version')
    await flushPromises()
    expect(getButton(wrapper, 'Apply to this task').exists()).toBe(true)
    await click('Continue (1)')
    await flushPromises()
    expect(wrapper.text()).toContain('Saved')
    expect(vi.mocked(updateReviewedFields).mock.calls.map(([id]) => id)).toEqual([
      items[50].work_item_id,
      items[51].work_item_id,
    ])
  } finally {
    wrapper.unmount()
  }
})
