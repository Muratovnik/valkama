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
    const changed = finderMatch(100)
    changed.item.title = 'Updated needle'
    vi.mocked(searchGlobalPlanningWorkItems)
      .mockResolvedValueOnce({
        ...response,
        items: items(1, 50),
        next_cursor: 'first',
        has_more: true,
      })
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ ...response, items: [changed, finderMatch(101)], next_cursor: null })
      .mockResolvedValueOnce({ ...response, items: [changed] })
    const wrapper = finder()
    await search(wrapper)
    const button = wrapper.get('button.finder-more')
    expect(button.text()).toBe('Show more matches')
    // It adds to the end of the list, so it stands there and not over the rows.
    const list = wrapper.get('[role="listbox"]').element
    expect(list.compareDocumentPosition(button.element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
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
    expect(wrapper.findAll('[role="option"]').at(-2)?.text()).toContain('Updated needle')
    expect(wrapper.findAll('[role="option"]').at(-2)?.text()).toContain('TASK-100')
    expect(wrapper.text()).toContain('101 matches shown.')
    expect(wrapper.text()).toContain('Results may have changed.')
    expect(button.element.isConnected).toBe(false)
    await wrapper.get('button.finder-retry').trigger('click')
    await vi.advanceTimersByTimeAsync(251)
    expect(searchGlobalPlanningWorkItems).toHaveBeenLastCalledWith(
      'needle',
      expect.any(AbortSignal),
      50,
      'start',
    )
    expect(wrapper.text()).not.toContain('Results may have changed.')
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

  it.each([
    ['en', false, 'Task TASK-8 was not found in the projects searched.', 'Retry search'],
    [
      'en',
      true,
      'Task TASK-8 was not found in the projects searched. The results below mention it.',
      'Retry search',
    ],
    ['ru', false, 'В проверенных проектах задача TASK-8 не найдена.', 'Повторить поиск'],
    [
      'ru',
      true,
      'В проверенных проектах задача TASK-8 не найдена. Ниже задачи, где она упоминается.',
      'Повторить поиск',
    ],
  ] as const)(
    'limits the exact miss to searched projects in %s (mentions: %s) and offers a retry',
    async (locale, mentions, notice, retryLabel) => {
      const partial = finderResponse('task-8')
      partial.items = mentions ? [finderMatch(7)] : []
      partial.coverage.push({
        space_ref: {
          ...present(partial.coverage[0], 'searched source').space_ref,
          space_key: 'AWAY',
        },
        status: 'unavailable',
        reason: 'store_not_attached',
      })
      vi.mocked(searchGlobalPlanningWorkItems)
        .mockResolvedValueOnce(partial)
        .mockResolvedValueOnce({ ...finderResponse('task-8'), items: [finderMatch(8)] })
      const wrapper = finder([], locale)
      await search(wrapper, ' task-8 ')
      expect(wrapper.get('[role="status"]').text()).toContain(notice)
      const field = wrapper.get<HTMLInputElement>('[role="combobox"]')
      await field.trigger('keydown', { key: 'Enter' })
      expect(wrapper.emitted('select')).toBeUndefined()
      const retryButton = wrapper.get('button.finder-retry')
      expect(retryButton.text()).toBe(retryLabel)
      await retryButton.trigger('click')
      expect(document.activeElement).toBe(field.element)
      expect(field.element.value).toBe(' task-8 ')
      await vi.advanceTimersByTimeAsync(251)
      expect(searchGlobalPlanningWorkItems).toHaveBeenLastCalledWith(
        'task-8',
        expect.any(AbortSignal),
        50,
        'start',
      )
      expect(wrapper.get('[role="option"]').text()).toContain('TASK-8')
      expect(wrapper.find('button.finder-retry').exists()).toBe(false)
    },
  )
})
