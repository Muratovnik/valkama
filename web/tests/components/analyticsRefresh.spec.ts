/**
 * What the Analytics page shows while its read is under way or after it failed, against a stand-in
 * for the read. The oracle is the requirement: a read again of the view on show that fails leaves
 * its figures — or its empty period — as they stood, and the bar says beside their age that the
 * read failed, with the way to ask once more, until an answer replaces them; a new view whose read
 * fails says it failed, since the last view's figures are not its own; while a new view is read the
 * last answer stays drawn, dimmed once the wait is long enough to be seen, and a read again of the
 * same view dims nothing. The rail's tiles are held in `analyticsRail.spec.ts`.
 */
import type { VueWrapper } from '@vue/test-utils'
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LOADING_DELAY_MS } from '@/shared/ui/loadingPresence.ts'

import { serveUsage, task, value } from '../fixtures/analytics.ts'
import type { TimedStretch } from '../fixtures/analytics.ts'
import { mountAnalytics, stubAnalyticsReads } from '../support/analyticsReads.ts'

vi.mock('@/pages/analytics/composables/useRailReads.ts', () => import('../support/quietRail.ts'))

/** Wednesday afternoon, the moment the page's reads are asked at. */
const NOW = new Date(2026, 10, 11, 14, 30)
const HOUR = 3600
const ITEM = task(12, 'Answer a review in one form')

/** Three hours this Monday, and three more three weeks back, which the past four weeks hold. */
const WORLD: TimedStretch[] = [
  { at: new Date(2026, 10, 9, 10), group: { work_item: ITEM }, spend: { seconds: 3 * HOUR } },
  { at: new Date(2026, 9, 20, 10), group: { work_item: ITEM }, spend: { seconds: 3 * HOUR } },
]
/** The same, with an hour more this Tuesday. */
const MORE: TimedStretch[] = [
  ...WORLD,
  { at: new Date(2026, 10, 10, 10), group: { work_item: ITEM }, spend: { seconds: HOUR } },
]

const time = (page: VueWrapper) =>
  page.get('.tile-figure[data-measure="time"]').text().replaceAll(/\s/gu, ' ')
const mark = (page: VueWrapper) => page.find('.refresh-failed')

/** A stand-in that answers from `world` until `failing` is set, then refuses every read. */
function readsThatFail() {
  const control = { failing: false, world: WORLD }
  const reads = stubAnalyticsReads((query) =>
    control.failing ? { status: 500 } : serveUsage(control.world, query),
  )
  return { control, reads }
}

async function refresh(page: VueWrapper) {
  await page.get('.analytics-refresh').trigger('click')
  await flushPromises()
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('a read again that fails', () => {
  it('withdraws the project chart when its new answer fails but the overview updates', async () => {
    let updated = false
    stubAnalyticsReads((query) => {
      // The current week by project; the days before it, which a refresh waits for, are read.
      const current = !query.get('from')?.includes('T')
      if (updated && current && query.get('group_by') === 'project') return { status: 500 }
      const stretches = updated ? MORE : WORLD
      return serveUsage(
        stretches.map((stretch) => ({
          ...stretch,
          group: { ...stretch.group, project: value('sample-project') },
        })),
        query,
      )
    })
    const page = await mountAnalytics()
    const projectChart = () => page.find('[data-region="field"]')
    expect(projectChart().exists()).toBe(true)
    expect(time(page)).toBe('3 h')

    updated = true
    await refresh(page)
    expect(time(page)).toBe('4 h')
    expect(projectChart().exists()).toBe(false)
    expect(page.text()).toContain('The period by project could not be loaded')
  })

  it('says that changes cannot be established when a period has work without prices', async () => {
    const world: TimedStretch[] = [
      {
        at: new Date(2026, 10, 9, 10),
        group: { work_item: ITEM },
        spend: { seconds: HOUR, tokens: 100, unpriced: 100 },
      },
      {
        at: new Date(2026, 10, 2, 10),
        group: { work_item: ITEM },
        spend: { seconds: HOUR, tokens: 100, cost: 1 },
      },
    ]
    stubAnalyticsReads((query) => serveUsage(world, query))
    const page = await mountAnalytics({ routeState: { measure: 'cost' } })
    const changes = page.get('.overview-changes')
    expect(changes.text()).toContain('Some work lacks comparable measurements')
    // Neither a whole change nor what is left of it: both would be a figure nobody measured.
    expect(changes.find('[data-part="whole"]').exists()).toBe(false)
    expect(changes.find('[data-part="rest"]').exists()).toBe(false)
    expect(changes.get('[data-changed="work_item"]').text()).toContain('No comparable data')
    expect(changes.text()).not.toContain('Nothing moved')
  })

  it('keeps the figures on show, says so beside their age, and goes when a retry lands', async () => {
    const { control, reads } = readsThatFail()
    const page = await mountAnalytics()
    expect(time(page)).toBe('3 h')
    expect(mark(page).exists()).toBe(false)

    control.failing = true
    await refresh(page)
    // The answer stays whole, no failure panel in its place, and the bar says the read failed.
    expect(time(page)).toBe('3 h')
    expect(page.find('.platform-state-panel').exists()).toBe(false)
    expect(page.find('.overview-panel').exists()).toBe(true)
    expect(mark(page).text()).toBe('Could not refresh · Retry')
    expect(mark(page).attributes('role')).toBe('status')

    // Asked again and failed again: the same figures and one mark.
    await refresh(page)
    expect(time(page)).toBe('3 h')
    expect(page.findAll('.refresh-failed')).toHaveLength(1)

    // The mark's own retry reads the page again; its answer replaces the figures and the mark.
    control.failing = false
    control.world = MORE
    const asked = reads.grouped('work_item').length
    await mark(page).get('button').trigger('click')
    await flushPromises()
    expect(reads.grouped('work_item').length).toBeGreaterThan(asked)
    expect(time(page)).toBe('4 h')
    expect(mark(page).exists()).toBe(false)
  })

  it('says so in Russian', async () => {
    const { control } = readsThatFail()
    const page = await mountAnalytics({}, 'ru')
    control.failing = true
    await refresh(page)
    expect(time(page)).toBe('3 ч')
    expect(mark(page).text()).toBe('Не удалось обновить · Повторить')
  })

  it('whose period before cannot be read keeps the answer on show with its comparison', async () => {
    // Only the same days of the week before, the read asked from a moment, are refused.
    const control = { failing: false, world: WORLD }
    stubAnalyticsReads((query) =>
      control.failing && query.get('from')?.includes('T')
        ? { status: 500 }
        : serveUsage(control.world, query),
    )
    const page = await mountAnalytics({ routeState: { by: 'work_item' } })
    const change = () => page.get('.spending-tiles .tile-change').text().replaceAll(/\s/gu, ' ')
    const compared = change()
    expect(compared).toContain('Nov 2 – 4')
    expect(page.find('.spending-unread').exists()).toBe(false)

    // A newer answer whose week before failed would take every change away and push the words
    // that say so in over the figures; the answer on show stays, and the bar says the read failed.
    control.failing = true
    control.world = MORE
    await refresh(page)
    expect(time(page)).toBe('3 h')
    expect(change()).toBe(compared)
    expect(page.find('.spending-unread').exists()).toBe(false)
    expect(mark(page).text()).toBe('Could not refresh · Retry')

    control.failing = false
    await mark(page).get('button').trigger('click')
    await flushPromises()
    expect(time(page)).toBe('4 h')
    expect(mark(page).exists()).toBe(false)
  })

  it('keeps an empty period on show', async () => {
    const { control } = readsThatFail()
    const page = await mountAnalytics({ projectId: 'empty' })
    expect(page.text()).toContain('Nothing was spent in this period')
    control.failing = true
    await refresh(page)
    expect(page.text()).toContain('Nothing was spent in this period')
    expect(page.find('[role="alert"]').exists()).toBe(false)
    expect(mark(page).exists()).toBe(true)
  })
})

describe('a read again of the overview', () => {
  it('keeps the chart it drew, however late the period by project lands', async () => {
    let updated = false
    const byProject = (stretches: readonly TimedStretch[]) =>
      stretches.map((stretch) => ({
        ...stretch,
        group: { ...stretch.group, project: value('sample-project') },
      }))
    const reads = stubAnalyticsReads((query) => {
      const current = !query.get('from')?.includes('T')
      if (updated && current && query.get('group_by') === 'project') return 'hold'
      return serveUsage(byProject(updated ? MORE : WORLD), query)
    })
    const page = await mountAnalytics()
    const chart = page.get('[data-region="field"]').element
    expect(time(page)).toBe('3 h')

    updated = true
    await refresh(page)
    // Shown now, the new figures would stand over a chart taken away.
    expect(time(page)).toBe('3 h')
    expect(page.get('[data-region="field"]').element).toBe(chart)

    for (const read of reads.held) read.release(serveUsage(byProject(MORE), read.query))
    await flushPromises()
    expect(time(page)).toBe('4 h')
    // The same element: a chart drawn anew loses the place its reader scrolled to.
    expect(page.get('[data-region="field"]').element).toBe(chart)
  })
})

describe('a new view', () => {
  it('whose read fails says it failed: the last view’s figures are not its own', async () => {
    const { control } = readsThatFail()
    const page = await mountAnalytics()
    expect(time(page)).toBe('3 h')
    control.failing = true
    await page.setProps({ routeState: { period: 'weeks4' } })
    await flushPromises()
    const alert = page.get('[role="alert"]')
    expect(alert.get('h2').text()).toBe('The usage of agent work could not be loaded.')
    expect(alert.get('button').text()).toBe('Retry')
    expect(alert.get('button').element.closest('[inert]')).toBeNull()
    control.failing = false
    await alert.get('button').trigger('click')
    await flushPromises()
    expect(page.find('[role="alert"]').exists()).toBe(false)
    expect(time(page)).toBe('6 h')
    expect(mark(page).exists()).toBe(false)
  })

  it('dims the last answer while it is read; a read again of the same view dims nothing', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOW })
    let holding = false
    const reads = stubAnalyticsReads((query) => (holding ? 'hold' : serveUsage(WORLD, query)))
    const page = await mountAnalytics()
    const dimmed = () => page.get('.overview-panel').classes('read-pending')
    const held = () => page.get('.overview-panel').element.hasAttribute('inert')
    const wait = async (ms: number) => {
      vi.advanceTimersByTime(ms)
      await flushPromises()
    }
    const releaseAll = async () => {
      for (const held of reads.held.splice(0)) held.release(serveUsage(WORLD, held.query))
      await flushPromises()
    }
    expect(dimmed()).toBe(false)

    // The same view read again, for longer than a wait takes to be shown: nothing dims.
    holding = true
    await refresh(page)
    await wait(1000)
    expect(dimmed()).toBe(false)
    expect(held()).toBe(false)
    await releaseAll()

    // A new period: the last answer stays, dimmed once the wait is long enough to be seen, and
    // drawn plainly again once the new one is in.
    await page.setProps({ routeState: { period: 'weeks4' } })
    await flushPromises()
    expect(time(page)).toBe('3 h')
    expect(dimmed()).toBe(false)
    expect(held()).toBe(true)
    await wait(LOADING_DELAY_MS)
    expect(dimmed()).toBe(true)
    expect(time(page)).toBe('3 h')
    holding = false
    await releaseAll()
    expect(held()).toBe(false)
    await wait(400)
    expect(time(page)).toBe('6 h')
    expect(dimmed()).toBe(false)
  })
})
