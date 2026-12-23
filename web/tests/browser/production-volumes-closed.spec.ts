/**
 * Done on the Volumes page leads to the Work list, at 1280px in English and at 390px in English
 * and in Russian. The oracle is DESIGN.md («Volumes»): Done counts what came to a close in the
 * page's period, so it opens the Work list of the same scope, ungrouped, with the category and the
 * filter's condition «Closed in a period» for the page's period, which the filter's panel names.
 * The page stands at today, on 25 October at noon; of the space's finished cards only MAIN-422
 * came to a close that day (`closedSpace`), and the page's read counts it alone.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { parsePlatformRoute, serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { volumesAnswer } from '../support/volumesDouble.ts'
import { installBackend } from './backend.ts'
import { closedSpace, expectFilters, openPanel, serveSpace } from './filterPage.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'

const CASES = [
  { width: 1280, height: 800, locale: 'en', done: 'Done', today: 'Today' },
  { width: 390, height: 844, locale: 'en', done: 'Done', today: 'Today' },
  { width: 390, height: 844, locale: 'ru', done: 'Выполнено', today: 'Сегодня' },
] as const

/** The cards the list draws, by the reference each row's opener carries, in the order they stand. */
const listRows = (page: Page) =>
  page
    .locator('.work-item-list tbody [data-reference]')
    .evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.reference ?? ''))

function closedAtBounds(first: number, end: number) {
  const times = new Map([
    ['MAIN-420', first - 1],
    ['MAIN-406', first],
    ['MAIN-422', end - 1],
    ['MAIN-421', end],
  ])
  return closedSpace().map((item) => {
    const time = times.get(item.reference)
    return time === undefined
      ? item
      : {
          ...item,
          created_at: new Date(first - 60_000).toISOString(),
          closed_at: new Date(time).toISOString(),
        }
  })
}

for (const day of [
  {
    zone: 'Pacific/Apia',
    date: '2011-12-29',
    after: '2011-12-31',
    first: '2011-12-29T00:00:00-10:00',
    end: '2011-12-31T00:00:00+14:00',
    offset: -600,
    change: '22087320:840',
    label: 'Dec 29, 2011',
    width: 1280,
    height: 720,
  },
  {
    zone: 'America/New_York',
    date: '2026-11-01',
    after: '2026-11-02',
    first: '2026-11-01T00:00:00-04:00',
    end: '2026-11-02T00:00:00-05:00',
    offset: -240,
    change: '29891880:-300',
    label: 'Nov 1, 2026',
    width: 1280,
    height: 720,
  },
  {
    zone: 'Australia/Lord_Howe',
    date: '2026-04-05',
    after: '2026-04-06',
    first: '2026-04-05T00:00:00+11:00',
    end: '2026-04-06T00:00:00+10:30',
    offset: 660,
    change: '29588580:630',
    label: 'Apr 5, 2026',
    width: 390,
    height: 844,
  },
]) {
  test.describe(day.zone, () => {
    test.use({ timezoneId: day.zone })

    test('a day across an offset change includes the first and last millisecond', async ({
      page,
    }) => {
      const first = Date.parse(day.first)
      const end = Date.parse(day.end)
      await page.clock.setFixedTime(new Date(end - 60_000))
      await page.setViewportSize({ width: day.width, height: day.height })
      await installBackend(page)
      await serveSpace(page, closedAtBounds(first, end))
      const asked: URLSearchParams[] = []
      await page.route('**/api/planning/volumes?*', (route) => {
        asked.push(new URL(route.request().url()).searchParams)
        const answer = volumesAnswer({ categories: { completed: 2 } })
        answer.volumes.period = { from: day.first, to: day.end, utc_offset: day.offset }
        return route.fulfill({ json: answer })
      })
      await page.goto(
        serializePlatformRoute({
          module_id: 'volumes',
          scope: spaceScope,
          state: { period: 'today' },
        }),
      )
      const number = page.locator('[data-number="completed"]')
      await expect(number.locator('[data-part="figure"]')).toHaveText('2')
      await expect(
        page.getByRole('heading', { name: `Closed · ${day.label}`, exact: true }),
      ).toBeVisible()
      expect(asked).toHaveLength(1)
      expect(asked[0].get('from')).toBe(day.date)
      expect(asked[0].get('to')).toBe(day.after)
      expect(asked[0].get('utc_offset')).toBe(String(day.offset))
      expect(asked[0].get('day_offsets')?.split(',')).toContain(day.change)
      await number.press('Enter')
      await expect
        .poll(async () => {
          const rows = await listRows(page)
          return rows.toSorted()
        })
        .toEqual(['MAIN-406', 'MAIN-422'])
    })
  })
}

for (const { width, height, locale, done, today } of CASES) {
  test(`at ${width}px in ${locale} Done opens the Work list of the cards closed in the period`, async ({
    page,
  }, testInfo) => {
    await page.clock.setFixedTime(new Date(2026, 9, 25, 12))
    await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
    await page.setViewportSize({ width, height })
    await installBackend(page)
    await serveSpace(page, closedSpace())
    await page.route('**/api/planning/volumes?*', (route) =>
      route.fulfill({ json: volumesAnswer({ categories: { completed: 1, active: 2 } }) }),
    )
    await page.goto(
      serializePlatformRoute({
        module_id: 'volumes',
        scope: spaceScope,
        state: { period: 'today' },
      }),
    )
    const number = page.locator('[data-number="completed"]')
    await expect(number.locator('[data-part="label"]')).toHaveText(done)
    const counted = Number(await number.locator('[data-part="figure"]').textContent())
    await page.screenshot({ path: testInfo.outputPath(`volumes-done-${width}-${locale}.png`) })
    await number.click()

    await expect.poll(() => parsePlatformRoute(new URL(page.url())).module_id).toBe('planning')
    const opened = parsePlatformRoute(new URL(page.url()))
    expect(opened.scope).toEqual(spaceScope)
    expect(opened.state).toEqual({ cat: 'completed', period: 'today', view: 'list' })
    // The list's cards are the one the number counts, and no other.
    await expect.poll(() => listRows(page)).toEqual(['MAIN-422'])
    expect(await listRows(page)).toHaveLength(counted)
    // The condition and the state are on, and the panel names the period and the state.
    await expectFilters(page, 2)
    await expectNoSilentClipping(page, `Done's list at ${width}px in ${locale}`)
    await page.screenshot({ path: testInfo.outputPath(`done-list-${width}-${locale}.png`) })
    const panel = await openPanel(page)
    await expect(panel.getByRole('combobox', { name: /^(?:Period|Период)$/u })).toHaveText(today)
    await expect(panel.getByRole('button', { pressed: true })).toHaveText([done])
  })
}
