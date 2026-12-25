/**
 * The Agent decisions page in the real app, against a double of the server's summary
 * (`decisionsDouble`), at 1280px in English and at 390px in English and in Russian. The oracle is
 * the page's contract in DESIGN.md: a decision is found by its point and its period, and its
 * card opens over the page on its History, which Back closes; a long period's thousand
 * decisions stand in one table that scrolls inside its own frame while the bar stays where it
 * was; an empty period says so in the page's words. On the card's History the event the
 * decision was recorded by carries the decision's mark, the point in the page's words, and an
 * event with no point carries none. Its table at each width is `production-decisions-table`.
 * Each run prints what it measured and keeps a picture of each state.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { planningWorkItemRef } from '@/shared/api/platformPlanningRefs.ts'
import { parsePlatformRoute } from '@/shared/api/platformRoute.ts'

import { decisionsBack } from '../support/decisionsDouble.ts'
import { record } from './analyticsPage.ts'
import { EVERY, openPage, pageAt, shoot, withSought, WORDS } from './decisionsPage.ts'
import { choosePeriodListed, periodList, periods, pressPeriod } from './periodList.ts'
import { workItem, workItemRef } from './planningFixtures.ts'
import { test } from './test.ts'

const SIZES = [
  { lang: 'en', width: 1280, height: 800, choosePeriod: pressPeriod, period: periods },
  { lang: 'en', width: 390, height: 844, choosePeriod: choosePeriodListed, period: periodList },
  { lang: 'ru', width: 390, height: 844, choosePeriod: choosePeriodListed, period: periodList },
] as const

const path = (page: Page) => page.url().slice(new URL(page.url()).origin.length)

/** Where each element's box starts, by its selector. */
async function starts(page: Page, selectors: readonly string[]) {
  const found: Record<string, number> = {}
  for (const selector of selectors) {
    const box = await page.locator(selector).first().boundingBox()
    found[selector] = box?.x ?? Number.NaN
  }
  return found
}

// Playwright hides scrollbars, and one that arrives narrows the frame on a real screen.
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } })

for (const size of SIZES) {
  const words = WORDS[size.lang]
  const tag = `${size.lang} ${size.width}`

  test.describe(`Agent decisions, ${size.lang} at ${size.width}px`, () => {
    test.use({ locale: size.lang === 'ru' ? 'ru-RU' : 'en-US' })

    test('a decision found by its point and period opens its card on History', async ({
      page,
    }, info) => {
      const double = await openPage(page, size, withSought())
      const rows = page.locator('.decisions-table tbody tr[data-event]')
      // Thirty decisions of the week with the ten points in turn: six are work the owner gave.
      await expect(rows).toHaveCount(24)
      await shoot(page, info, `ready-${tag}`)
      // The bar's first control and the table's frame stand on one left edge.
      const edges = await starts(page, [
        '.decisions-bar [data-scope-choice]',
        '.decisions-table .section-table-frame',
      ])
      const lefts = Object.values(edges)
      expect(Math.max(...lefts) - Math.min(...lefts), JSON.stringify(edges)).toBeLessThanOrEqual(1)

      // The point first: this week holds no goal closed, and the page says so.
      await page.getByRole('combobox', { name: words.point }).click()
      await page.getByRole('option', { name: words.pointWord }).click()
      await expect(page.getByText(words.empty)).toBeVisible()
      await expect.poll(() => double.asked.at(-1)?.getAll('point')).toEqual(['goal_close'])

      // The past four weeks reach it.
      await size.choosePeriod(page, words.weeks4)
      await expect(rows).toHaveCount(1)
      await expect(rows.first()).toContainText(words.pointWord)
      const view = pageAt({ period: 'weeks4', point: 'goal_close' })
      await expect.poll(() => path(page)).toBe(view)

      await rows.first().getByRole('link', { name: words.event }).click()
      const drawer = page.locator('.drawer')
      await expect(drawer).toContainText(workItem.title)
      await expect(drawer.getByRole('tab', { name: words.events })).toHaveAttribute(
        'aria-selected',
        'true',
      )
      const origin = page.getByRole('heading', { name: words.exact, exact: true })
      const exact = drawer.locator('section').filter({ has: origin })
      await expect(exact).toHaveCount(1)
      await expect(exact.locator('.entry-point')).toHaveText(words.mark)
      const opened = parsePlatformRoute(new URL(page.url()))
      expect(opened.module_id).toBe('decisions')
      expect(opened.state).toEqual({
        period: 'weeks4',
        point: 'goal_close',
        history_event: `${workItemRef.reference}:1`,
      })
      expect(planningWorkItemRef(opened.entity)).toEqual(workItemRef)
      await shoot(page, info, `card-${tag}`)
      // The mark's sign starts on the edge of the words it marks.
      const eventRow = exact.locator('li.entry').first()
      const markLefts = await Promise.all(
        ['.entry-detail', '.entry-point'].map(async (part) => {
          const box = await eventRow.locator(part).boundingBox()
          return box?.x ?? Number.NaN
        }),
      )
      expect(Math.abs(markLefts[0] - markLefts[1]), JSON.stringify(markLefts)).toBeLessThanOrEqual(
        1,
      )
      await record(info, `decisions edges ${tag}`, { page: edges, mark: markLefts })

      // Back closes the card and gives the page back as it was left.
      await page.goBack()
      await expect(drawer).toBeHidden()
      await expect.poll(() => path(page)).toBe(view)
      await expect(rows).toHaveCount(1)
      await rows.first().getByRole('link', { name: words.open }).click()
      await expect(drawer.getByRole('tab', { name: words.overview, exact: true })).toHaveAttribute(
        'aria-selected',
        'true',
      )
      await expect(drawer.getByRole('tab', { name: words.events })).toHaveAttribute(
        'aria-selected',
        'false',
      )
      expect(parsePlatformRoute(new URL(page.url())).state).toEqual({
        period: 'weeks4',
        point: 'goal_close',
      })
      await record(info, `decisions found ${tag}`, {
        asked: double.asked.map((query) => query.toString()),
      })
    })

    test('a long period stands in one table that scrolls inside its own frame', async ({
      page,
    }, info) => {
      const double = await openPage(
        page,
        size,
        decisionsBack(1000, new Date(Date.now() - 60_000)),
        { ...EVERY, period: 'weeks4' },
      )
      const rows = page.locator('.decisions-table tbody tr[data-event]')
      const frame = page.locator('.decisions-table .section-table-frame')
      await expect(page.locator('.decisions-table-count')).toHaveText(words.count(1000))
      // The first thirty stand; the rest come by the press after the last of them.
      await expect(rows).toHaveCount(30)
      const all = frame.getByRole('button', { name: words.all })
      await expect(all).not.toBeInViewport()
      await frame.evaluate((element) => element.scrollTo({ top: element.scrollHeight }))
      await expect(all).toBeInViewport({ ratio: 1 })
      await shoot(page, info, `long-first-${tag}`)
      await all.click()
      await expect(rows).toHaveCount(1000)
      await expect(all).toHaveCount(0)
      await expect(rows.nth(30)).toBeFocused()
      await expect(rows.nth(30)).toBeInViewport({ ratio: 1 })
      await shoot(page, info, `long-${tag}`)

      const bar = page.locator('.decisions-bar')
      const before = await bar.boundingBox()
      const sizes = await frame.evaluate((element) => ({
        client: element.clientHeight,
        scroll: element.scrollHeight,
      }))
      expect(sizes.scroll).toBeGreaterThan(sizes.client)
      await frame.evaluate((element) => element.scrollTo({ top: element.scrollHeight }))
      await expect(rows.last()).toBeInViewport()
      const after = await bar.boundingBox()
      expect(after?.y).toBe(before?.y)
      const outer = await page
        .locator('.module-frame')
        .evaluate((element) => element.scrollHeight - element.clientHeight)
      expect(outer, 'the module frame has nothing to scroll').toBeLessThanOrEqual(1)
      const panel = await page
        .locator('.decisions-panel')
        .evaluate((element) => element.scrollHeight - element.clientHeight)
      expect(panel, 'the panel under the bar has nothing to scroll').toBeLessThanOrEqual(1)
      const frameEnd = await frame.evaluate((element) => element.getBoundingClientRect().bottom)
      expect(frameEnd, 'the frame ends inside the window').toBeLessThanOrEqual(size.height)
      await shoot(page, info, `long-end-${tag}`)
      await record(info, `decisions long ${tag}`, {
        pages: double.asked.map((query) => [query.get('limit'), query.get('offset')]),
        frame: { ...sizes, end: frameEnd, panel },
        bar: { before: before?.y, after: after?.y },
      })
      expect(double.asked.map((query) => query.get('offset'))).toEqual([
        '0',
        '200',
        '400',
        '600',
        '800',
      ])
    })

    test('an empty period says so in the page’s words', async ({ page }, info) => {
      await openPage(page, size, [])
      await expect(page.getByText(words.empty)).toBeVisible()
      await expect(page.locator('.decisions-table')).toHaveCount(0)
      await expect(size.period(page)).toBeVisible()
      await shoot(page, info, `empty-${tag}`)
    })
  })
}
