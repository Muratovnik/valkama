/**
 * The overview's cards of first values while the page reads again. The oracle is the design rule
 * for what is read over what stands: the whole of the last view stays, its cards with it, until
 * the next one's figures come, and then no row of the last view stands under them; the same view
 * read again keeps every row until its own next answer.
 */
import { flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { serveUsage, task, value } from '../fixtures/analytics.ts'
import type { TimedStretch } from '../fixtures/analytics.ts'
import { mountAnalytics, stubAnalyticsReads } from '../support/analyticsReads.ts'

/** Wednesday afternoon, the moment the page's reads are asked at. */
const NOW = new Date(2026, 10, 11, 14, 30)
const stretch = (model: string, on: Date): TimedStretch => ({
  at: on,
  group: { work_item: task(1, 'One'), model: value(model), project: value('alpha') },
  spend: { seconds: 3600 },
})
/** One model this week, and another the week before, which only four weeks hold. */
const WORLD = [
  stretch('model-a', new Date(2026, 10, 9, 10)),
  stretch('model-b', new Date(2026, 10, 3, 10)),
]

const models = (page: VueWrapper) => page.findAll('[data-card="model"] .ranked-row')
const waits = (page: VueWrapper) => page.find('[data-card="model"] .overview-top-wait').exists()

/** The cards' own read of the models, apart from the one of the period before. */
const byModel = (query: URLSearchParams) =>
  query.get('group_by') === 'model' && !query.get('from')?.includes('T')

/** The page on this week, then after `move`, with every read `held` names kept from answering. */
async function readAfter(
  move: (page: VueWrapper) => Promise<unknown>,
  held: (query: URLSearchParams) => boolean,
) {
  let holding = false
  const reads = stubAnalyticsReads((query) =>
    holding && held(query) ? 'hold' : serveUsage(WORLD, query),
  )
  const page = await mountAnalytics()
  expect(models(page)).toHaveLength(1)
  holding = true
  await move(page)
  await flushPromises()
  return {
    page,
    answer: async () => {
      holding = false
      for (const one of reads.held) one.release(serveUsage(WORLD, one.query))
      await flushPromises()
    },
  }
}

const chooseWeeks = (page: VueWrapper) => page.setProps({ routeState: { period: 'weeks4' } })
const refreshLater = (page: VueWrapper) => {
  vi.setSystemTime(NOW.getTime() + 60_000)
  return page.get('.analytics-refresh').trigger('click')
}

describe('a card of first values, while the page reads', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('keeps its rows for as long as the figures over it stay', async () => {
    const { page, answer } = await readAfter(chooseWeeks, () => true)
    expect(models(page)).toHaveLength(1)
    expect(waits(page)).toBe(false)
    await answer()
    expect(models(page)).toHaveLength(2)
  })

  it('keeps its rows through a refresh that its own answer comes after', async () => {
    const { page, answer } = await readAfter(refreshLater, byModel)
    expect(models(page)).toHaveLength(1)
    expect(waits(page)).toBe(false)
    await answer()
    expect(models(page)).toHaveLength(1)
  })

  it('waits, without the last period’s rows, once the new figures stand over it', async () => {
    const { page, answer } = await readAfter(chooseWeeks, byModel)
    expect(models(page)).toHaveLength(0)
    expect(waits(page)).toBe(true)
    await answer()
    expect(models(page)).toHaveLength(2)
  })
})
