import { effectScope } from 'vue'

/**
 * What the search for a card says while it holds nothing: the wait until the words typed have an
 * answer, a search that ended without one, and only then that no card has those words.
 */
import { flushPromises } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import { useCardSearch } from '@/entities/work-item/composables/useCardSearch.ts'

const search = vi.hoisted(() => vi.fn<() => Promise<{ items: unknown[] }>>())
vi.mock('@/shared/api/planningGlobalSearchApi.ts', () => ({
  searchGlobalPlanningWorkItems: search,
}))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

afterEach(() => {
  vi.useRealTimers()
})

it('says there is no such card only once the search has answered so', async () => {
  vi.useFakeTimers()
  const scope = effectScope()
  const cards = scope.run(() => useCardSearch(() => ({ own: 'own', space: undefined })))
  if (!cards) throw new Error('no scope')
  const says = () => cards.waiting.value || cards.emptyLabel.value
  const rest = async () => {
    await vi.advanceTimersByTimeAsync(200)
    await flushPromises()
  }

  search.mockRejectedValueOnce(new Error('busy'))
  cards.search('api')
  expect(says()).toBe('platform.states.loading')
  await rest()
  expect(says()).toBe('finder.failures.request_failed')

  search.mockResolvedValueOnce({ items: [] })
  cards.search('api')
  expect(says()).toBe('platform.states.loading')
  await rest()
  expect(says()).toBe('requests.kinds.noCards')
  cards.search('')
  expect(says()).toBe('requests.kinds.cardHint')
  scope.stop()
})
