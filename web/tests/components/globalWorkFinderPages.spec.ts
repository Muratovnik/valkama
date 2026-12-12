import { flushPromises } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import { searchGlobalPlanningWorkItems } from '@/shared/api/planningGlobalSearchApi.ts'
import type { GlobalPlanningSearch } from '@/shared/api/planningGlobalSearchApi.ts'

import { deferred } from '../fixtures/workItem.ts'
import { finderMatch, finderResponse } from '../support/globalFinder.ts'
import { setupFinder } from '../support/mountFinder.ts'
import { present } from '../support/present.ts'

vi.mock('@/shared/api/planningGlobalSearchApi.ts', () => ({
  searchGlobalPlanningWorkItems: vi.fn(),
}))
const { finder, search } = setupFinder()

const items = (start: number, count: number) =>
  Array.from({ length: count }, (_, index) => finderMatch(start + index))

describe('global task finder pages', () => {
  it('appends past match 100, keeps current rows while loading, and deduplicates repeats', async () => {
    const response = finderResponse()
    const pending = deferred<GlobalPlanningSearch>()
    vi.mocked(searchGlobalPlanningWorkItems)
      .mockResolvedValueOnce({
        ...response,
        items: items(1, 50),
        next_cursor: 'first',
        has_more: true,
      })
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ ...response, items: items(100, 2), next_cursor: null })
    const wrapper = finder()
    await search(wrapper)
    const button = wrapper.get('button.finder-more')
    expect(button.text()).toBe('Show more matches')
    await button.trigger('click')
    expect(searchGlobalPlanningWorkItems).toHaveBeenLastCalledWith(
      'needle',
      expect.any(AbortSignal),
      50,
      'first',
    )
    expect(wrapper.findAll('[role="option"]')).toHaveLength(50)
    expect(button.attributes('aria-disabled')).toBe('true')
    pending.resolve({ ...response, items: items(51, 50), next_cursor: 'second', has_more: true })
    await flushPromises()
    expect(wrapper.findAll('[role="option"]')).toHaveLength(100)
    await button.trigger('click')
    await flushPromises()
    expect(wrapper.findAll('[role="option"]')).toHaveLength(101)
    expect(wrapper.findAll('[role="option"]').at(-1)?.text()).toContain('TASK-101')
    expect(wrapper.text()).toContain('101 matches shown.')
    expect(button.element.isConnected).toBe(false)
  })

  it('retries the same failed continuation while keeping the matches and aborts it on a new query', async () => {
    const pending = deferred<GlobalPlanningSearch>()
    vi.mocked(searchGlobalPlanningWorkItems)
      .mockResolvedValueOnce({ ...finderResponse(), next_cursor: 'first', has_more: true })
      .mockRejectedValueOnce(new Error('C:/private/store'))
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ ...finderResponse('fresh'), items: [finderMatch(99)] })
    const wrapper = finder()
    await search(wrapper)
    const button = wrapper.get('button.finder-more')
    await button.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Could not load more matches.')
    expect(wrapper.text()).not.toContain('C:/private')
    expect(wrapper.get('[role="option"]').text()).toContain('TASK-7')
    expect(button.text()).toBe('Retry loading more matches')
    await button.trigger('click')
    const [, signal, , after] = present(
      vi.mocked(searchGlobalPlanningWorkItems).mock.calls[2],
      'retried continuation',
    )
    expect(after).toBe('first')
    await search(wrapper, 'fresh')
    expect(signal.aborted).toBe(true)
    pending.resolve({ ...finderResponse(), items: [finderMatch(8)], next_cursor: null })
    await flushPromises()
    expect(wrapper.get('[role="option"]').text()).toContain('TASK-99')
    expect(wrapper.text()).not.toContain('TASK-8')
  })
})
