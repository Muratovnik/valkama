/**
 * The pauses section of the Analytics page, against stand-ins for its usage and pauses reads. The
 * oracle is the requirement of the view: «Pauses» stands on the rail after the quota and
 * before the dimensions; its read goes back to the transcripts, so it is asked only while its
 * section is on show — when it opens, when the period changes and on the bar's refresh, never for
 * the measure; its entry says what it shows, as the others show figures. Its heading is its name
 * on the rail and stands, with the choice of wait, from the first moment of the read. Its panel
 * shows, for the wait chosen (the machine first), a table per environment with a line for each
 * bucket its requests fell in, and none for another, and a line of their sum whose shares are of
 * the sum's tokens. In a project's scope it reads that project's runs and says so beside its
 * heading, in a space's the runs on the work its board holds, and a new space or project is read
 * again; on the global page every run. An environment's heading breaks between its words, so
 * its model id never ends a line at its hyphen. Every table has the same seven columns;
 * the cold requests sent during background work are «—» where the client does not tell it. A
 * wait with no request, an answer with none, a first read that failed and a read again that
 * failed each say so in words of their own; a read of a new space that fails shows none of the
 * last space's tables.
 *
 * The figures come from `PAUSES`: the Claude subagent's machine waits read 990 of 1,000 and 10 of
 * 1,000, so its sum reads 50%, and wrote the rest, 50%.
 */
import type { VueWrapper } from '@vue/test-utils'
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LOADING_DELAY_MS, LOADING_MIN_SHOWN_MS } from '@/shared/ui/loadingPresence.ts'

import { serveUsage, task, value } from '../fixtures/analytics.ts'
import type { TimedStretch } from '../fixtures/analytics.ts'
import { PAUSES, pausesAnswer, pausesOf, row } from '../fixtures/pauses.ts'
import { mountAnalytics, stubAnalyticsReads } from '../support/analyticsReads.ts'

const NOW = new Date(2026, 10, 11, 14, 30)

const WORLD: TimedStretch[] = [
  {
    at: new Date(2026, 10, 10, 10),
    group: { work_item: task(1, 'One'), model: value('model-a') },
    spend: { seconds: 3600, tokens: 1000, cost: 1 },
  },
]
const usage = (query: URLSearchParams) => serveUsage(WORLD, query)

const environments = (page: VueWrapper) =>
  page.findAll('[data-environment]').map((block) => block.find('.level-heading').text())
const block = (page: VueWrapper, client: string) =>
  page
    .findAll('[data-environment]')
    .find((one) => JSON.parse(one.attributes('data-environment') ?? '[]')[0] === client)
const line = (page: VueWrapper, client: string, bucket: string) =>
  (block(page, client)?.find(`[data-bucket="${bucket}"]`).findAll('td') ?? []).map((cell) =>
    cell.text(),
  )
const heads = (page: VueWrapper, client: string) =>
  (block(page, client)?.findAll('thead th') ?? []).map((cell) => cell.text())

async function chooseWait(page: VueWrapper, label: string) {
  const option = page.findAll('.segmented-option').find((one) => one.text() === label)
  await option?.trigger('click')
  await flushPromises()
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('the pauses section', () => {
  it('stands on the rail after the quota, and is read only while it is on show', async () => {
    const reads = stubAnalyticsReads(usage, undefined, () => pausesAnswer(PAUSES))
    const page = await mountAnalytics()
    const rail = page.findAll('[data-section]').map((one) => one.attributes('data-section'))
    expect(rail.slice(rail.indexOf('quota_week'), rail.indexOf('quota_week') + 2)).toEqual([
      'quota_week',
      'pauses',
    ])
    expect(reads.pausesAsked).toHaveLength(0)
    expect(page.get('[data-section="pauses"]').text()).toBe('PausesCache after a pause')

    await page.setProps({ routeState: { by: 'pauses' } })
    await flushPromises()
    expect(reads.pausesAsked).toHaveLength(1)
    expect([...reads.pausesAsked[0].keys()].sort()).toEqual(['from', 'to', 'utc_offset'])

    await page.setProps({ routeState: { by: 'pauses', measure: 'cost' } })
    await flushPromises()
    expect(reads.pausesAsked).toHaveLength(1)
    await page.setProps({ routeState: { by: 'pauses', period: 'weeks4' } })
    await flushPromises()
    expect(reads.pausesAsked).toHaveLength(2)
    expect(reads.pausesAsked[1].get('from')).not.toBe(reads.pausesAsked[0].get('from'))

    await page.get('.analytics-refresh').trigger('click')
    await flushPromises()
    expect(reads.pausesAsked).toHaveLength(3)
    await page.setProps({ routeState: {} })
    await page.get('.analytics-refresh').trigger('click')
    await flushPromises()
    expect(reads.pausesAsked).toHaveLength(3)
  })

  it('counts the runs of the page’s project in a project scope, and every run on the global page', async () => {
    const reads = stubAnalyticsReads(usage, undefined, (query) =>
      pausesAnswer({ ...PAUSES, project: query.get('project') }),
    )
    const page = await mountAnalytics({
      routeState: { by: 'pauses' },
      projectId: 'rover',
      projectTitle: 'Rover',
    })
    expect(reads.pausesAsked.map((query) => query.get('project'))).toEqual(['rover'])
    expect(page.get('.pauses-panel [data-part="scope"]').text()).toBe('project Rover')
    expect(environments(page)).toHaveLength(2)

    await page.setProps({ projectId: null, projectTitle: null })
    await flushPromises()
    expect(reads.pausesAsked.map((query) => query.has('project'))).toEqual([true, false])
    expect(page.get('.pauses-panel [data-part="scope"]').text()).toBe('all projects')
  })

  it('counts the runs of the space the context strip chose, and reads again when it changes', async () => {
    const reads = stubAnalyticsReads(usage, undefined, () => pausesAnswer(PAUSES))
    const page = await mountAnalytics({
      routeState: { by: 'pauses' },
      space: 'MAIN',
      spaceTitle: 'Main',
    })
    const asked = () => reads.pausesAsked.map((query) => [query.get('space'), query.get('project')])
    expect(asked()).toEqual([['MAIN', null]])
    expect(page.get('.pauses-panel [data-part="scope"]').text()).toBe('space Main')

    await page.setProps({ space: 'BETA', spaceTitle: 'Beta' })
    await flushPromises()
    expect(asked()).toEqual([
      ['MAIN', null],
      ['BETA', null],
    ])
    await page.setProps({ projectId: 'beta', projectTitle: 'Beta project' })
    await flushPromises()
    expect(asked().at(-1)).toEqual(['BETA', 'beta'])
    await page.setProps({ space: null, spaceTitle: null, projectId: null, projectTitle: null })
    await flushPromises()
    expect(asked()).toHaveLength(4)
    expect(asked().at(-1)).toEqual([null, null])
  })

  it('shows its heading and choice of wait while the first read waits', async () => {
    const reads = stubAnalyticsReads(usage, undefined, () => 'hold')
    const page = await mountAnalytics({ routeState: { by: 'pauses' } })
    expect(page.get('.pauses-panel .level-heading').text()).toBe('Pauses')
    expect(page.findAll('.pauses-panel .segmented-option').map((one) => one.text())).toEqual([
      'Machine',
      'Person',
      'Wakes',
    ])
    expect(page.find('.pauses-panel .work-dots').exists()).toBe(true)
    // The line the server's progress will take stands from the first moment, so it moves nothing.
    expect(page.get('.pauses-panel [data-part="wait-detail"]').text()).toBe('')
    reads.held[0]?.release(pausesAnswer(PAUSES))
    await flushPromises()
    expect(environments(page)).toHaveLength(2)
  })

  it('says how many runs a first read has parsed, in its one loading panel, while the server is still reading', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'], now: NOW })
    let asks = 0
    const reads = stubAnalyticsReads(usage, undefined, () => {
      asks += 1
      if (asks === 1)
        return {
          status: 202,
          body: {
            interface_version: 'valkama-analytics-api',
            reading: { runs_read: 640, runs_left: 1199 },
          },
        }
      return 'hold'
    })
    const page = await mountAnalytics({ routeState: { by: 'pauses' } })
    await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS)
    expect(reads.held).toHaveLength(1)
    const panel = page.get('.pauses-panel .platform-state-panel')
    expect(panel.get('[data-part="wait-detail"]').text()).toBe('Runs read: 640 of 1,839.')
    expect(page.findAll('.pauses-panel .work-dots')).toHaveLength(1)
    expect(page.find('.pauses-panel [data-note]').exists()).toBe(false)
    reads.held[0]?.release(pausesAnswer(PAUSES))
    await flushPromises()
    // Once the indicator is visible the panel holds it for its minimum (DESIGN.md).
    expect(environments(page)).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(LOADING_MIN_SHOWN_MS)
    expect(page.find('[data-part="wait-detail"]').exists()).toBe(false)
    expect(environments(page)).toHaveLength(2)
  })

  it('shows a table per environment with the buckets of the wait and their sum, for the machine first', async () => {
    stubAnalyticsReads(usage, undefined, () => pausesAnswer(PAUSES))
    const page = await mountAnalytics({ routeState: { by: 'pauses' } })
    expect(environments(page)).toEqual([
      'Claude Code · subagent · claude-sonnet-4-5 · subscription',
      'Codex · main session · gpt-5-codex · sign-in not known',
    ])
    // Each word of a heading is a box of its own, so a model id goes to the next line whole.
    const words = block(page, 'claude')?.findAll('.level-heading .whole-word') ?? []
    expect(words.map((one) => one.text())).toContain('claude-sonnet-4-5')
    const chart = block(page, 'claude')?.get('figure')
    expect(chart?.attributes('aria-label')).toContain('Requests by pause length')
    expect(chart?.findAll('.ranked-value').map((cell) => cell.text())).toEqual(['10', '4'])
    expect(
      chart?.findAll('.ranked-bar').map((bar) => (bar.element as HTMLElement).style.inlineSize),
    ).toEqual(['100%', '40%'])
    expect(block(page, 'codex')?.get('.ranked-bar').element.getAttribute('style')).toContain('30%')
    expect(page.text()).toContain('shared scale for all wait types, 0 to 10')
    await chooseWait(page, 'Table')
    const claude = block(page, 'claude')
    expect(claude?.findAll('tbody tr').map((one) => one.attributes('data-bucket'))).toEqual([
      '0-4m',
      '5-6m',
      'total',
    ])
    const columns = ['Pause', 'Requests', 'Read', 'Written', 'Cold', 'Cold in background', 'Cost']
    expect(heads(page, 'claude')).toEqual(columns)
    expect(heads(page, 'codex')).toEqual(columns)
    expect(
      block(page, 'codex')
        ?.findAll('tbody tr')
        .map((one) => one.attributes('data-bucket')),
    ).toEqual(['0-4m', 'total'])
    const [requests, read, written, cold, background, cost] = line(page, 'claude', 'total')
    expect([requests, read, written, cold, background]).toEqual(['14', '50%', '50%', '4', '1'])
    expect(cost).toContain('1.75')
    expect(cost).toContain('14 of 14 priced')
    expect(line(page, 'codex', 'total').slice(0, 5)).toEqual(['3', '75%', '0%', '0', '—'])
  })

  it('keeps one count scale and duration order across Machine, Person and Wakes', async () => {
    const sample = pausesOf([
      row({ bucket: '6-30m', requests: 4, context: 100, read: 10 }),
      row({ bucket: '5-6m', requests: 1, context: 100, read: 10 }),
      row({ bucket: '60-70m', wait: 'person', requests: 600, context: 100, read: 10 }),
      row({ bucket: '60-70m', wait: 'person', requests: 400, context: 100, read: 10 }),
      row({ bucket: '6-30m', wait: 'wake', requests: 4, context: 100, read: 10 }),
    ])
    sample.buckets.reverse()
    stubAnalyticsReads(usage, undefined, () => pausesAnswer(sample))
    const page = await mountAnalytics({ routeState: { by: 'pauses' } })
    const bars = () =>
      page
        .get('[data-environment] figure')
        .findAll('[data-key]')
        .map((item) => ({
          bucket: item.attributes('data-key'),
          width: (item.get('.ranked-bar').element as HTMLElement).style.inlineSize,
          count: item.get('.ranked-value').text(),
        }))
    const caption = () => page.get('.pauses-chart-caption').text()
    const scale = 'Requests by pause length · shared scale for all wait types, 0 to 1,000'
    expect(bars()).toEqual([
      { bucket: '5-6m', width: '0.1%', count: '1' },
      { bucket: '6-30m', width: '0.4%', count: '4' },
    ])
    expect(caption()).toBe(scale)
    await chooseWait(page, 'Person')
    expect(bars()).toEqual([{ bucket: '60-70m', width: '100%', count: '1,000' }])
    expect(caption()).toBe(scale)
    await chooseWait(page, 'Wakes')
    expect(bars()).toEqual([{ bucket: '6-30m', width: '0.4%', count: '4' }])
    expect(caption()).toBe(scale)
  })

  it('separates a known zero, an unknown price and a subtotal across buckets', async () => {
    const [first, second] = PAUSES.rows
    const sample = pausesOf([
      { ...first, estimated_api_cost_usd: 0 },
      { ...second, unpriced_requests: second.requests, estimated_api_cost_usd: 0 },
    ])
    stubAnalyticsReads(usage, undefined, () => pausesAnswer(sample))
    const page = await mountAnalytics({ routeState: { by: 'pauses' } })
    await chooseWait(page, 'Table')
    expect(line(page, 'claude', first.bucket).at(-1)).toMatch(/0/)
    expect(line(page, 'claude', second.bucket).at(-1)).toBe('No price')
    expect(line(page, 'claude', 'total').at(-1)).toContain('10 of 14 priced')
  })

  it('switches to a person’s waits, and says so when no wake ran', async () => {
    stubAnalyticsReads(usage, undefined, () => pausesAnswer(PAUSES))
    const page = await mountAnalytics({ routeState: { by: 'pauses' } })
    await chooseWait(page, 'Person')
    expect(environments(page)).toEqual([
      'Claude Code · main session · claude-sonnet-4-5 · subscription',
    ])
    await chooseWait(page, 'Table')
    expect(line(page, 'claude', '60-70m').slice(0, 2)).toEqual(['1', '10%'])
    expect(
      block(page, 'claude')
        ?.findAll('tbody tr')
        .map((one) => one.attributes('data-bucket')),
    ).toEqual(['60-70m', 'total'])
    await chooseWait(page, 'Wakes')
    expect(environments(page)).toEqual([])
    expect(page.get('[data-note="no-requests"]').text()).toContain(
      'No keep-warm wake ran in this period.',
    )
  })

  it('says when no request followed a pause in the period, and nothing the period does not bear out', async () => {
    // Four weeks is the longest period the bar offers: «Choose a longer period» was no way out.
    stubAnalyticsReads(usage, undefined, () => pausesAnswer(pausesOf([])))
    for (const [locale, words] of [
      ['en', 'No model request followed a pause in this period.'],
      ['ru', 'В этом периоде ни один запрос к модели не шёл после паузы.'],
    ] as const) {
      const page = await mountAnalytics({ routeState: { by: 'pauses', period: 'weeks4' } }, locale)
      expect(page.get('.pauses-panel .empty-title').text()).toBe(words)
      expect(page.get('.pauses-panel').text()).not.toMatch(/longer|длиннее/u)
      page.unmount()
    }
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

  it('says how many transcripts were unavailable with and without matching requests', async () => {
    const partial = { ...PAUSES, runs: { read: 3, missing: 2 } }
    stubAnalyticsReads(usage, undefined, () => pausesAnswer(partial))
    const page = await mountAnalytics({ routeState: { by: 'pauses' } }, 'ru')
    expect(environments(page)).toHaveLength(2)
    const missing = () => page.get('[data-note="missing-transcripts"]').text()
    expect(missing()).toBe('Недоступны 2 переписки.')
    await chooseWait(page, 'Разбудки')
    expect(environments(page)).toHaveLength(0)
    expect(missing()).toBe('Недоступны 2 переписки.')
    expect(page.get('[data-note="no-requests"]').text()).toBe(
      'В прочитанных переписках нет подходящих запросов.',
    )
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
})
