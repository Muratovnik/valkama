/**
 * The task a remark goes to, looked for by its words: a search that failed is not told as one that
 * found nothing.
 */
import { defineComponent } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import { useRemarkTasks } from '@/features/text-remark/useRemarkTasks.ts'

import { searchOpenPlanningWorkItems } from '@/shared/api/planningSearchApi.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

vi.mock('@/shared/api/planningSearchApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/planningSearchApi.ts')>()),
  searchOpenPlanningWorkItems: vi.fn(),
}))

afterEach(() => vi.useRealTimers())

it('says that the search could not finish, until the next words are typed', async () => {
  vi.useFakeTimers()
  vi.mocked(searchOpenPlanningWorkItems).mockRejectedValueOnce(new Error('offline'))
  vi.mocked(searchOpenPlanningWorkItems).mockResolvedValue([])
  const Host = defineComponent({
    setup() {
      const { emptyLabel, search } = useRemarkTasks(() => null)
      return { emptyLabel, search }
    },
    template: '<input @input="search($event.target.value)" /><p>{{ emptyLabel }}</p>',
  })
  const wrapper = mount(Host, { global: { plugins: [createAppI18n('en')] } })
  const type = async (words: string) => {
    await wrapper.get('input').setValue(words)
    await vi.advanceTimersByTimeAsync(200)
    await flushPromises()
    return wrapper.get('p').text()
  }
  const none = wrapper.get('p').text()
  expect(await type('payroll')).toBe('The search could not finish.')
  expect(await type('payroll check')).toBe(none)
})
