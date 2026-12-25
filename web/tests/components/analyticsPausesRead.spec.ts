/**
 * The pauses section's read over time, against stand-ins for the page's usage and pauses reads.
 * The oracle is the read's contract (`usePausesRead`): while it is read again the answer on show
 * stays; a read again that fails keeps it and says so, and a first read that fails says the
 * pauses could not be read and may be asked again. A read of another space or period keeps the
 * tables on show, dimmed once the wait is long enough to be seen, and drops them if it fails; what
 * a failed read took off the screen does not come back while the next is read. A later read always
 * replaces an earlier one: the read it replaces is stopped, and its answer, come late, never draws
 * over the newer one. The section opened again is read anew, and a read the page leaves behind
 * when it closes is stopped.
 */
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LOADING_DELAY_MS } from '@/shared/ui/loadingPresence.ts'

import { PAUSES, pausesAnswer, pausesOf } from '../fixtures/pauses.ts'
import { mountAnalytics, stubAnalyticsReads } from '../support/analyticsReads.ts'
import { environments, PAUSES_NOW as NOW, pausesUsage as usage } from '../support/pausesPanel.ts'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  localStorage.clear()
})

/** The paths asked of the server at `priority`, or at none. */
const asked = (priority?: RequestPriority) =>
  vi
    .mocked(fetch)
    .mock.calls.filter(([, init]) => init?.priority === priority)
    .map(([url]) => new URL(url as string, 'http://127.0.0.1').pathname)

describe('the pauses read', () => {
  it('is asked first, and the rail’s tiles then hold no more than two connections', async () => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    // Nothing is answered, so what is asked is what stands in the browser's queue together.
    stubAnalyticsReads(
      () => 'hold',
      undefined,
      () => 'hold',
    )
    await mountAnalytics({ routeState: { by: 'pauses' } })
    expect(asked()).toContain('/api/analytics/pauses')
    expect([...asked(), ...asked('low')]).not.toContain('/api/analytics/usage')
    // The rest of the page does not stand still for as long as a slow answer takes.
    await vi.advanceTimersByTimeAsync(5000)
    await flushPromises()
    const tiles = asked('low')
    expect(new Set(tiles)).toEqual(new Set(['/api/analytics/usage']))
    expect(tiles.length).toBeLessThanOrEqual(2)
  })

  it.each([
    ['answered', () => pausesAnswer(PAUSES)],
    ['refused', () => ({ status: 500 })],
  ])('lets the rest of the page read as soon as it is %s', async (_, answer) => {
    const { held } = stubAnalyticsReads(usage, undefined, () => 'hold')
    await mountAnalytics({ routeState: { by: 'pauses' } })
    expect(asked('low')).not.toContain('/api/analytics/usage')
    held[0]?.release(answer())
    await flushPromises()
    expect(asked('low')).toContain('/api/analytics/usage')
  })

  it('says a first read failed and reads again on retry', async () => {
    let failing = true
    const reads = stubAnalyticsReads(usage, undefined, () =>
      failing ? { status: 500 } : pausesAnswer(PAUSES),
    )
    const page = await mountAnalytics({ routeState: { by: 'pauses' } })
    expect(page.get('.platform-state-panel').text()).toContain(
      'The pauses before model requests could not be loaded.',
    )
    failing = false
    await page.get('.platform-state-retry').trigger('click')
    await flushPromises()
    expect(reads.pausesAsked).toHaveLength(2)
    expect(environments(page)).toHaveLength(2)
  })

  it('keeps the tables on show when a read again fails, and says so', async () => {
    let failing = false
    stubAnalyticsReads(usage, undefined, () => (failing ? { status: 500 } : pausesAnswer(PAUSES)))
    const page = await mountAnalytics({ routeState: { by: 'pauses' } })
    failing = true
    await page.get('.analytics-refresh').trigger('click')
    await flushPromises()
    expect(environments(page)).toHaveLength(2)
    expect(page.get('[data-note="failed-again"]').text()).toBe(
      'The pauses could not be loaded again, so these are from the read before.',
    )
  })

  it('keeps a confirmed zero and shows the failure of its refresh', async () => {
    let failing = false
    stubAnalyticsReads(usage, undefined, () =>
      failing ? { status: 500 } : pausesAnswer(pausesOf([])),
    )
    const page = await mountAnalytics({ routeState: { by: 'pauses' } })
    expect(page.find('[data-note="failed-again"]').exists()).toBe(false)
    failing = true
    await page.get('.analytics-refresh').trigger('click')
    await flushPromises()
    expect(page.get('.pauses-panel .empty-title').text()).toBe(
      'No model request followed a pause in this period.',
    )
    expect(page.get('[data-note="failed-again"]').attributes('role')).toBe('status')
  })

  it('shows no tables of the space before when the read of a new space fails', async () => {
    stubAnalyticsReads(usage, undefined, (query) =>
      query.get('space') === 'BETA' ? { status: 500 } : pausesAnswer(PAUSES),
    )
    const page = await mountAnalytics({
      routeState: { by: 'pauses' },
      space: 'MAIN',
      spaceTitle: 'Main',
    })
    expect(environments(page)).toHaveLength(2)

    await page.setProps({ space: 'BETA', spaceTitle: 'Beta' })
    await flushPromises()
    expect(environments(page)).toHaveLength(0)
    expect(page.find('[data-note="failed-again"]').exists()).toBe(false)
    expect(page.get('.platform-state-panel').text()).toContain(
      'The pauses before model requests could not be loaded.',
    )
  })

  it('keeps no tables of an earlier space while the next is read after a space whose read failed', async () => {
    const reads = stubAnalyticsReads(usage, undefined, (query) => {
      if (query.get('space') === 'BETA') return { status: 500 }
      return query.get('space') === 'GAMMA' ? 'hold' : pausesAnswer(PAUSES)
    })
    const page = await mountAnalytics({
      routeState: { by: 'pauses' },
      space: 'MAIN',
      spaceTitle: 'Main',
    })
    expect(environments(page)).toHaveLength(2)
    await page.setProps({ space: 'BETA', spaceTitle: 'Beta' })
    await flushPromises()
    expect(environments(page)).toHaveLength(0)

    await page.setProps({ space: 'GAMMA', spaceTitle: 'Gamma' })
    await flushPromises()
    expect(reads.held).toHaveLength(1)
    expect(environments(page)).toHaveLength(0)
    expect(page.find('.pauses-panel .platform-state-wait').exists()).toBe(true)
    expect(page.get('.pauses-panel').classes('read-pending')).toBe(false)
  })

  it('dims the tables of the last period while the new one is read; a read again of the same period dims nothing', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOW })
    let holding = false
    const reads = stubAnalyticsReads(usage, undefined, () =>
      holding ? 'hold' : pausesAnswer(PAUSES),
    )
    const page = await mountAnalytics({ routeState: { by: 'pauses' } })
    const dimmed = () => page.get('.pauses-panel').classes('read-pending')
    const wait = async (ms: number) => {
      vi.advanceTimersByTime(ms)
      await flushPromises()
    }
    const releaseAll = async () => {
      for (const held of reads.held.splice(0)) held.release(pausesAnswer(PAUSES))
      await flushPromises()
    }
    expect(environments(page)).toHaveLength(2)
    expect(dimmed()).toBe(false)

    // The same period read again, for longer than a wait takes to be shown: nothing dims.
    holding = true
    await page.get('.analytics-refresh').trigger('click')
    await flushPromises()
    await wait(1000)
    expect(dimmed()).toBe(false)
    await releaseAll()

    // A new period: the last tables stay, dimmed once the wait is long enough to be seen, and
    // drawn plainly again once the new read is in.
    await page.setProps({ routeState: { by: 'pauses', period: 'weeks4' } })
    await flushPromises()
    expect(reads.held).toHaveLength(1)
    expect(environments(page)).toHaveLength(2)
    expect(dimmed()).toBe(false)
    await wait(LOADING_DELAY_MS)
    expect(dimmed()).toBe(true)
    expect(environments(page)).toHaveLength(2)
    await releaseAll()
    await wait(400)
    expect(environments(page)).toHaveLength(2)
    expect(dimmed()).toBe(false)
  })

  it('stops the read of the last period, and draws the new one even when the last answers after it', async () => {
    const reads = stubAnalyticsReads(usage, undefined, () => 'hold')
    const page = await mountAnalytics({ routeState: { by: 'pauses' } })
    await page.setProps({ routeState: { by: 'pauses', period: 'weeks4' } })
    await flushPromises()
    expect(reads.held).toHaveLength(2)
    const [last, now] = reads.held
    expect(last.signal?.aborted).toBe(true)
    expect(now.signal?.aborted).toBe(false)

    now.release(pausesAnswer(PAUSES))
    await flushPromises()
    expect(environments(page)).toHaveLength(2)
    last.release(pausesAnswer(pausesOf([])))
    await flushPromises()
    expect(environments(page)).toHaveLength(2)
    expect(page.find('.pauses-panel .empty-title').exists()).toBe(false)
  })

  it('stops a refresh asked again, and draws the second answer whatever order they come in', async () => {
    let holding = false
    const reads = stubAnalyticsReads(usage, undefined, () =>
      holding ? 'hold' : pausesAnswer(pausesOf([])),
    )
    const page = await mountAnalytics({ routeState: { by: 'pauses' } })
    expect(page.get('.pauses-panel .empty-title').text()).toBe(
      'No model request followed a pause in this period.',
    )
    holding = true
    await page.get('.analytics-refresh').trigger('click')
    await flushPromises()
    await page.get('.analytics-refresh').trigger('click')
    await flushPromises()
    expect(reads.held).toHaveLength(2)
    const [first, second] = reads.held
    expect(first.signal?.aborted).toBe(true)
    expect(second.signal?.aborted).toBe(false)

    second.release(pausesAnswer(PAUSES))
    await flushPromises()
    expect(environments(page)).toHaveLength(2)
    first.release(pausesAnswer(pausesOf([])))
    await flushPromises()
    expect(environments(page)).toHaveLength(2)
    expect(page.find('[data-note="failed-again"]').exists()).toBe(false)
  })

  it('reads anew, from its first wait, when the section is opened again', async () => {
    let holding = false
    const reads = stubAnalyticsReads(usage, undefined, () =>
      holding ? 'hold' : pausesAnswer(PAUSES),
    )
    const page = await mountAnalytics({ routeState: { by: 'pauses' } })
    expect(environments(page)).toHaveLength(2)
    await page.setProps({ routeState: {} })
    await flushPromises()
    holding = true
    await page.setProps({ routeState: { by: 'pauses' } })
    await flushPromises()
    expect(reads.pausesAsked).toHaveLength(2)
    expect(environments(page)).toHaveLength(0)
    expect(page.find('.pauses-panel .platform-state-wait').exists()).toBe(true)
  })

  it('stops its read when the page closes', async () => {
    const reads = stubAnalyticsReads(usage, undefined, () => 'hold')
    const page = await mountAnalytics({ routeState: { by: 'pauses' } })
    expect(reads.held).toHaveLength(1)
    expect(reads.held[0].signal?.aborted).toBe(false)
    page.unmount()
    expect(reads.held[0].signal?.aborted).toBe(true)
  })
})
