import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import PlanningBulkEdit from '@/pages/planning/PlanningBulkEdit.vue'

import CancelGoalDialog from '@/features/work-item-closing/CancelGoalDialog.vue'
import ConfirmCloseDialog from '@/features/work-item-closing/ConfirmCloseDialog.vue'

import { updateReviewedFields } from '@/shared/api/planningApi.ts'
import {
  cancelWorkItem,
  confirmWorkItemClose,
  fetchCancelPreview,
} from '@/shared/api/planningClosingApi.ts'
import { messages } from '@/shared/i18n/index.ts'

import { getButton, workItemFixture } from '../fixtures/workItem.ts'
import { typeLabel } from '../support/bulkLabels.ts'

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  updateReviewedFields: vi.fn(),
}))
vi.mock('@/shared/api/planningClosingApi.ts', () => ({
  cancelWorkItem: vi.fn(),
  confirmWorkItemClose: vi.fn(),
  fetchCancelPreview: vi.fn(),
}))

const options = (locale = 'ru') => ({
  global: { plugins: [createI18n({ legacy: false, locale, messages })], stubs: { teleport: true } },
  attachTo: document.body,
})
const item = { ...workItemFixture('Release', 2), kind: 'goal' as const, state: null }

it('shows which rows can take another label and distinguishes literal names in the request preview', async () => {
  const labels = Array.from({ length: 32 }, (_, i) => String(i))
  const items = [labels.slice(1), labels, [], ['а, б'], ['а', 'б']].map((labels, i) => ({
    ...workItemFixture('Task', 1),
    reference: `QA-${i + 1}`,
    work_item_id: String(i),
    labels,
  }))
  const wrapper = mount(PlanningBulkEdit, {
    props: {
      items,
      space: { space_key: 'QA', data_scope_id: '11111111-1111-4111-8111-111111111111' },
    },
    ...options('en'),
  })
  try {
    const click = (text: string) => getButton(wrapper, text).trigger('click')
    await click('Replace with open matches (5)')
    await click('Choose action (5)')
    await typeLabel(wrapper, 'No labels')
    await click('Preview (5)')
    expect(wrapper.text()).toContain('This task already has 32.')
    expect(wrapper.text()).toContain('No labels → "No labels"')
    expect(wrapper.text()).toContain('"а, б" → "а, б", "No labels"')
    expect(wrapper.text()).toContain('"а", "б" → "а", "б", "No labels"')
    vi.mocked(updateReviewedFields).mockRejectedValue(new Error('Conflict'))
    await click('Apply (4)')
    await flushPromises()
    expect(vi.mocked(updateReviewedFields).mock.calls.map(([id]) => id)).toEqual([
      '0',
      '2',
      '3',
      '4',
    ])
  } finally {
    wrapper.unmount()
  }
})

it('shows the same localized confirmation and previous mark it submits', async () => {
  const step = {
    id: 'previous',
    text: 'Загрузка',
    claimed_by: '',
    done_by: 'worker',
    done: true,
    by_previous_holder: true,
  }
  const wrapper = mount(ConfirmCloseDialog, {
    props: { open: true, item: { ...item, checklist: [step] }, state: 'done' },
    ...options(),
  })
  try {
    const summary = {
      done: 'Владелец подтвердил закрытие всех вложенных работ.',
      next: 'Дальнейших действий нет. Все вложенные работы закрыты.',
    }
    expect(wrapper.get('[data-step="previous"]').text()).toContain('Вы подтвердите повторно.')
    expect(wrapper.text()).toContain(summary.done)
    expect(wrapper.text()).toContain(summary.next)
    await wrapper.get('button[type=submit]').trigger('click')
    await flushPromises()
    expect(confirmWorkItemClose).toHaveBeenCalledWith(
      expect.objectContaining({ summary, ticks: ['previous'] }),
    )
  } finally {
    wrapper.unmount()
  }
})

it('shows the retained work, replacement next step and trimmed reason before cancellation', async () => {
  vi.mocked(fetchCancelPreview).mockResolvedValue({
    list_token: 'token',
    cancels: [],
    dependents: [],
  })
  const wrapper = mount(CancelGoalDialog, {
    props: {
      open: true,
      item: { ...item, summary: { done: 'Запуск', next: 'Публикация' } },
      state: 'dropped',
    },
    ...options(),
  })
  try {
    await flushPromises()
    await wrapper.get('textarea').setValue(' Дубль ')
    const summary = {
      done: 'Запуск',
      next: 'Дальнейших действий нет. Работа отменена.',
      why: 'Дубль',
    }
    expect(wrapper.text()).toContain('Сделано (сохранится) · Запуск')
    expect(wrapper.text()).toContain(summary.next)
    expect(wrapper.text()).toContain('Причина · Дубль')
    await wrapper.get('button[type=submit]').trigger('click')
    await flushPromises()
    expect(cancelWorkItem).toHaveBeenCalledWith(
      expect.objectContaining({ summary, reason: summary.why }),
    )
  } finally {
    wrapper.unmount()
  }
})
