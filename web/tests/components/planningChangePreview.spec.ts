import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import CancelGoalDialog from '@/features/work-item-closing/CancelGoalDialog.vue'
import ConfirmCloseDialog from '@/features/work-item-closing/ConfirmCloseDialog.vue'

import {
  cancelWorkItem,
  confirmWorkItemClose,
  fetchCancelPreview,
} from '@/shared/api/planningClosingApi.ts'
import { messages } from '@/shared/i18n/index.ts'

import { workItemFixture } from '../fixtures/workItem.ts'

vi.mock('@/shared/api/planningClosingApi.ts', () => ({
  cancelWorkItem: vi.fn(),
  confirmWorkItemClose: vi.fn(),
  fetchCancelPreview: vi.fn(),
}))

const options = () => ({
  global: {
    plugins: [createI18n({ legacy: false, locale: 'ru', messages })],
    stubs: { teleport: true },
  },
  attachTo: document.body,
})
const item = { ...workItemFixture('Release', 2), kind: 'goal' as const, state: null }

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
    const report = wrapper.get('.closing-fields')
    const words = report.findAll('dd').map((part) => part.text())
    expect(report.findAll('dt').map((label, index) => [label.text(), words[index]])).toEqual([
      ['Сделано (сохранится)', summary.done],
      ['Что дальше', summary.next],
      ['Причина', summary.why],
    ])
    await wrapper.get('button[type=submit]').trigger('click')
    await flushPromises()
    expect(cancelWorkItem).toHaveBeenCalledWith(
      expect.objectContaining({ summary, reason: summary.why }),
    )
  } finally {
    wrapper.unmount()
  }
})
