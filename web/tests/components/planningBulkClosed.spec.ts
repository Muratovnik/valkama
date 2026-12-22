import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import PlanningBulkEdit from '@/pages/planning/PlanningBulkEdit.vue'

import { EMPTY_WORK_FILTER } from '@/entities/work-item/utils/workFilter.ts'

import { updateReviewedFields } from '@/shared/api/planningApi.ts'
import { messages } from '@/shared/i18n/index.ts'

import { getButton, workItemFixture } from '../fixtures/workItem.ts'
import { typeLabel } from '../support/bulkLabels.ts'

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  updateReviewedFields: vi.fn(),
}))

const first = workItemFixture('Still open', 2)
const items = [
  first,
  { ...first, reference: 'QA-321', work_item_id: 'second' },
  ...['one', 'two', 'three'].map((id, index) => ({
    ...first,
    open: false,
    reference: `QA-${400 + index}`,
    work_item_id: id,
  })),
]

it.each([
  {
    place: 'the board',
    boardFilter: EMPTY_WORK_FILTER,
    take: 'Открытые по фильтру (2)',
    takeAll: 'Вместе с закрытыми (5)',
  },
  {
    place: 'the list',
    boardFilter: undefined,
    take: 'Заменить на открытые по фильтру (2)',
    takeAll: 'Заменить на все вместе с закрытыми (5)',
  },
])(
  'takes open tasks alone on $place unless closed ones are asked for',
  async ({ boardFilter, take, takeAll }) => {
    const wrapper = mount(PlanningBulkEdit, {
      props: {
        space: { space_key: 'QA', data_scope_id: '11111111-1111-4111-8111-111111111111' },
        items,
        matches: items.length,
        ...(boardFilter ? { boardFilter } : {}),
      },
      global: {
        plugins: [createI18n({ legacy: false, locale: 'ru', messages })],
        stubs: { teleport: true },
      },
      attachTo: document.body,
    })
    await getButton(wrapper, take).trigger('click')
    expect(wrapper.text()).toContain('Выбрано: 2')
    await getButton(wrapper, takeAll).trigger('click')
    expect(wrapper.text()).toContain('Выбрано: 5')
    // With nothing closed under the filter there is no second choice to make.
    await wrapper.setProps({ items: items.slice(0, 2) })
    expect(wrapper.text()).not.toContain('закрытыми')
    // A pass over everything open, with no filter, writes to the open tasks and to no other.
    await wrapper.setProps({ items })
    await getButton(wrapper, take).trigger('click')
    await getButton(wrapper, 'К действию (2)').trigger('click')
    await typeLabel(wrapper, 'срочно', 'Добавить метки')
    await getButton(wrapper, 'Предпросмотр (2)').trigger('click')
    await flushPromises()
    vi.mocked(updateReviewedFields).mockReset().mockRejectedValue(new Error('No answer'))
    await getButton(wrapper, 'Применить (2)').trigger('click')
    await flushPromises()
    expect(vi.mocked(updateReviewedFields).mock.calls.map(([id]) => id)).toEqual([
      first.work_item_id,
      'second',
    ])
    wrapper.unmount()
  },
)
