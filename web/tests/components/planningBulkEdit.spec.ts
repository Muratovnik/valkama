import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import PlanningBulkEdit from '@/pages/planning/PlanningBulkEdit.vue'

import { EMPTY_WORK_FILTER } from '@/entities/work-item/utils/workFilter.ts'

import { fetchWorkItem, updateReviewedField } from '@/shared/api/planningApi.ts'
import { messages } from '@/shared/i18n/index.ts'
import VTextInput from '@/shared/ui/VTextInput.vue'

import { deferred, getButton, workItemFixture } from '../fixtures/workItem.ts'

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  updateReviewedField: vi.fn(),
  fetchWorkItem: vi.fn(),
}))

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
  vi.mocked(updateReviewedField).mockClear().mockRejectedValueOnce(new Error('Conflict'))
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
    expect(getButton(wrapper, 'Add label').attributes('disabled')).toBeDefined()
    await wrapper.setProps({ boardFilter: EMPTY_WORK_FILTER, items: [first, same], matches: 2 })
    expect(wrapper.text()).toContain('Selected: 0')
    await click('Open matches (2)')
    await wrapper.setProps({ items: [first, { ...same, revision: 5, labels: [] }] })
    await click('Add label')
    expect(wrapper.findAllComponents(VTextInput)).toHaveLength(1)
    await wrapper.getComponent(VTextInput).get('input').setValue('review')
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
    expect(updateReviewedField).not.toHaveBeenCalled()
    await click('Apply (1)')
    await flushPromises()
    expect(updateReviewedField).toHaveBeenCalledExactlyOnceWith(
      first.work_item_id,
      2,
      'add_label',
      'review',
    )
    expect(getButton(wrapper, 'Read current version').exists()).toBe(true)
  } finally {
    wrapper.unmount()
    vi.mocked(updateReviewedField).mockReset()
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
    await wrapper.getComponent(VTextInput).get('input').setValue('review')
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
    expect(wrapper.text().match(/Restore previous labels/gu)).toHaveLength(1)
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
    expect(wrapper.text()).toContain('"agent-label" → "agent-label", "review"')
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
    const pending = deferred<typeof first>()
    vi.mocked(updateReviewedField).mockReturnValueOnce(pending.promise)
    const restore = getButton(wrapper, 'Restore previous labels')
    await Promise.all([restore.trigger('click'), restore.trigger('click')])
    expect(updateReviewedField).toHaveBeenCalledTimes(4)
    expect(updateReviewedField).toHaveBeenLastCalledWith(
      first.work_item_id,
      3,
      'remove_label',
      'review',
    )
    pending.resolve({ ...first, revision: 4 })
    await flushPromises()
    expect(wrapper.text()).toContain('Restored to No labels')
    vi.mocked(updateReviewedField).mockRejectedValueOnce(new Error('Lost response'))
    await getButton(wrapper, 'Restore previous labels').trigger('click')
    await flushPromises()
    expect(updateReviewedField).toHaveBeenLastCalledWith(
      second.work_item_id,
      5,
      'remove_label',
      'review',
    )
    expect(wrapper.text()).toContain('Could not confirm the restore')
    vi.mocked(fetchWorkItem).mockResolvedValueOnce({
      ...second,
      revision: 6,
      labels: ['later', 'review'],
    })
    await getButton(wrapper, 'Read current version').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Current value: "later", "review"')
    expect(wrapper.text()).not.toContain('Restore previous labels')
    expect(wrapper.text()).not.toContain('Apply to this task')
    expect(updateReviewedField).toHaveBeenCalledTimes(5)
  } finally {
    wrapper.unmount()
  }
})

it.each([
  ['Set priority', 'Restore previous priority', 'priority', 'high'],
  ['Remove label', 'Restore previous labels', 'add_label', 'review'],
])('restores only the changed row after %s', async (operation, restore, inverse, value) => {
  const first = { ...workItemFixture('Task', 7), labels: ['review', 'keep'] }
  const after = {
    ...first,
    revision: 8,
    ...(inverse === 'priority' ? { priority: 'medium' as const } : { labels: ['keep'] }),
  }
  const same = {
    ...after,
    reference: 'QA-321',
    work_item_id: '00000000-0000-4000-8000-000000000321',
  }
  vi.mocked(updateReviewedField)
    .mockClear()
    .mockResolvedValueOnce(after)
    .mockResolvedValueOnce({ ...first, revision: 9 })
  const wrapper = mount(PlanningBulkEdit, {
    props: {
      space: { space_key: 'QA', data_scope_id: '11111111-1111-4111-8111-111111111111' },
      items: [first, same],
    },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', messages })],
      stubs: { teleport: true },
    },
    attachTo: document.body,
  })
  try {
    await getButton(wrapper, 'Replace with open matches (2)').trigger('click')
    await getButton(wrapper, 'Choose action (2)').trigger('click')
    await wrapper.getComponent(VTextInput).get('input').setValue('review')
    await getButton(wrapper, operation).trigger('click')
    await getButton(wrapper, 'Preview (2)').trigger('click')
    expect(wrapper.text()).toContain('Already set')
    await getButton(wrapper, 'Apply (1)').trigger('click')
    await flushPromises()
    await getButton(wrapper, restore).trigger('click')
    await flushPromises()
    expect(updateReviewedField).toHaveBeenCalledTimes(2)
    expect(updateReviewedField).toHaveBeenLastCalledWith(first.work_item_id, 8, inverse, value)
    expect(wrapper.text()).toContain('Restored to')
    expect(wrapper.text()).not.toContain(restore)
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
    await getButton(wrapper, words.action).trigger('click')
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

it('replaces hidden selections without following later matches or writing unchanged rows', async () => {
  const first = workItemFixture('Task', 2)
  const items = Array.from({ length: 53 }, (_, index) => ({
    ...first,
    reference: `QA-${index + 1}`,
    title: index >= 50 ? 'Target' : 'Other',
    labels: index === 52 ? ['review'] : [],
    work_item_id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
  }))
  vi.mocked(updateReviewedField).mockClear()
  const wrapper = mount(PlanningBulkEdit, {
    props: {
      items,
      space: { space_key: 'QA', data_scope_id: '11111111-1111-4111-8111-111111111111' },
    },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', messages })],
      stubs: { teleport: true },
    },
    attachTo: document.body,
  })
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
    await wrapper.getComponent(VTextInput).get('input').setValue('review')
    await click('Preview (3)')
    expect(wrapper.findAll('.bulk-preview strong').map((ref) => ref.text())).toEqual([
      'QA-51',
      'QA-52',
      'QA-53',
    ])
    expect(updateReviewedField).not.toHaveBeenCalled()
    const pending = deferred<typeof first>()
    vi.mocked(updateReviewedField)
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ ...items[51], revision: 3, labels: ['review'] })
    await click('Apply (2)')
    await click('Pause after this task')
    pending.reject(new Error('Lost response'))
    await flushPromises()
    expect(updateReviewedField).toHaveBeenCalledTimes(1)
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
    expect(vi.mocked(updateReviewedField).mock.calls.map(([id]) => id)).toEqual([
      items[50].work_item_id,
      items[51].work_item_id,
    ])
  } finally {
    wrapper.unmount()
  }
})
