/**
 * What the Analytics page does not know, said where its figures stand. The oracle is the
 * requirement: the week's tile says how many accounts no source read and their part of all
 * agents' time, by the rules of each language and never as zero where that part is unknown, and
 * keeps the room of those words while the quota is read; the ring of a window's models names each
 * model with no price, with its tokens, which no share counts. Neither stands where everything is
 * known.
 */
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import WindowDetail from '@/pages/analytics/components/WindowDetail.vue'

import { serveUsage, value } from '../fixtures/analytics.ts'
import type { TimedStretch } from '../fixtures/analytics.ts'
import { quotaAnswer, quotaAt } from '../fixtures/quota.ts'
import { SPENT_NOW as NOW, WORK, WORK_GROUP, SPENT_WORLD as WORLD } from '../fixtures/quotaSpent.ts'
import { mountAnalytics, stubAnalyticsReads } from '../support/analyticsReads.ts'
import { seriesEntries } from '../support/legend.ts'
import { plain, tile } from '../support/quotaPanel.ts'

const usage = (query: URLSearchParams) => serveUsage(WORLD, query)
const [, NIGHT, UNREAD] = quotaAt(NOW).accounts as [typeof WORK, typeof WORK, typeof WORK]

/** The quota of the accounts `read` and of one unread organization for each share of the time. */
const quotaWith = (read: (typeof WORK)[], shares: (number | null)[]) => () =>
  quotaAnswer({
    ...quotaAt(NOW),
    accounts: [
      ...read,
      ...shares.map((share, index) => ({
        ...UNREAD,
        organization: `org-${index}`,
        account: `org-${index}/`,
        unread_time_share: share,
      })),
    ],
  })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  localStorage.clear()
})

/** Every note on the rail, by its section, with the quota as given. */
async function notesWith(
  shares: (number | null)[],
  read: (typeof WORK)[] = [WORK],
  locale: 'en' | 'ru' = 'en',
) {
  stubAnalyticsReads(usage, quotaWith(read, shares))
  const page = await mountAnalytics({}, locale)
  expect(tile(page, 'quota_week').attributes('data-section')).toBe('quota_week')
  const notes = page
    .findAll('.analytics-rail-entry')
    .flatMap((entry) =>
      entry
        .findAll('[data-rail-note]')
        .map((note) => [entry.attributes('data-section'), plain(note.text())]),
    )
  page.unmount()
  return notes
}
const onWeek = (words: string) => [['quota_week', words]]

it('says on the week’s tile how many accounts no source read and their part of the time', async () => {
  expect(await notesWith([0.99])).toEqual(onWeek('1 more account without data (99% of agent time)'))
  expect(await notesWith([0.5, 0.25])).toEqual(
    onWeek('2 more accounts without data (75% of agent time)'),
  )
  expect(await notesWith([0.99], [WORK], 'ru')).toEqual(
    onWeek('ещё 1 аккаунт без данных (99 % времени агентов)'),
  )
  expect(await notesWith([0.2, 0.2, 0.2], [WORK], 'ru')).toEqual(
    onWeek('ещё 3 аккаунта без данных (60 % времени агентов)'),
  )
  expect(await notesWith([0.1, 0.1, 0.1, 0.1, 0.1], [WORK], 'ru')).toEqual(
    onWeek('ещё 5 аккаунтов без данных (50 % времени агентов)'),
  )
  // Beside no named account none is «more».
  expect(await notesWith([1], [])).toEqual(onWeek('1 account without data (100% of agent time)'))
})

it('says a part of the time never as more or less than it is, nor as zero where it is unknown', async () => {
  expect(await notesWith([0.9999])).toEqual(
    onWeek('1 more account without data (>99% of agent time)'),
  )
  expect(await notesWith([0.0001])).toEqual(
    onWeek('1 more account without data (<1% of agent time)'),
  )
  expect(await notesWith([null])).toEqual(onWeek('1 more account without data'))
})

it('says nothing there where every account is read', async () => {
  expect(await notesWith([], [WORK, NIGHT])).toEqual([])
})

it('keeps the room of the words said last while the quota is read, unseen', async () => {
  stubAnalyticsReads(usage, quotaWith([WORK], [0.99]))
  const first = await mountAnalytics()
  const said = tile(first, 'quota_week').get('[data-rail-note]').text()
  first.unmount()

  stubAnalyticsReads(usage, () => 'hold')
  const waiting = tile(await mountAnalytics(), 'quota_week')
  expect(waiting.get('.rail-tile').attributes('data-state')).toBe('loading')
  const room = waiting.get('.rail-tile-note-room')
  expect([room.text(), room.attributes('aria-hidden')]).toEqual([said, 'true'])
  expect(waiting.find('[data-rail-note]').exists()).toBe(false)
})

/** Work in the five hours of «Work» on a model with no price. */
const free = (model: string, unpriced: number): TimedStretch => ({
  at: new Date(2026, 10, 11, 13),
  group: { ...WORK_GROUP, model: value(model) },
  spend: { seconds: 60, tokens: 10, unpriced },
})

/** What used the window, in the side panel. */
const spendOf = (page: VueWrapper) => page.getComponent(WindowDetail).get('.window-spend')

/** The ring of the models of the five hours of «Work», opened as its button opens it. */
async function modelRing(world: TimedStretch[]) {
  stubAnalyticsReads((query) => serveUsage(world, query), quotaWith([WORK], []))
  const page = await mountAnalytics({ routeState: { by: 'quota_five_hour' } })
  await page.get('.quota-window[data-window="five_hour"] [data-spend]').trigger('click')
  await page.setProps({ routeState: page.emitted<[Record<string, string>]>('state')?.at(-1)?.[0] })
  await flushPromises()
  const models = spendOf(page)
    .findAll('[role="radio"]')
    .find((one: DOMWrapper<Element>) => one.text() === 'Models')
  await models?.trigger('click')
  await flushPromises()
  return page
}
const absent = (page: VueWrapper) =>
  spendOf(page)
    .findAll('.donut-chart [data-absent]')
    .map((one) => one.findAll('span').map((part) => plain(part.text())))
const legend = (page: VueWrapper) => seriesEntries(spendOf(page)).map((one) => plain(one.text()))
const PRICED = ['m-a≈ $10.00 · 77%', 'm-b≈ $3.00 · 23%']

it('names each model with no price under the ring with its tokens, the most first, and in no share', async () => {
  const page = await modelRing([...WORLD, free('m-new', 1200), free('m-newer', 27_100_000)])
  expect(absent(page)).toEqual([
    ['m-newer', '27.1M tokens without a price'],
    ['m-new', '1.2K tokens without a price'],
  ])
  expect(legend(page)).toEqual(PRICED)
})

it('names none where every model has a price', async () => {
  const page = await modelRing(WORLD)
  expect(legend(page)).toEqual(PRICED)
  expect(absent(page)).toEqual([])
})
