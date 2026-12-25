/**
 * The type scale and the row grid as they are drawn (DESIGN.md, System rules): every text on a
 * screen is 13, 15 or 18px, and 12px only as the number in a badge; its line is the 16, 20 or
 * 24px that goes with its size, which grows with it; the open object's name is
 * the one text at 18px, and a section, which its tab names, has none; and every row of a list, a board or a table is a whole number of
 * four-pixel steps tall, at a desktop's width and a phone's.
 *
 * Six sizes with four leadings each stood 13px text at 15.6, 16.9 and 18.85px and rows at 41.8,
 * 54.6 and 74.5px, so no two lists beside each other shared a line. A component's own check saw
 * its own row; this one reads all of them the same way.
 */
import { expect } from '@playwright/test'
import type { Page, TestInfo } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { decisionsBack, decisionsDouble } from '../support/decisionsDouble.ts'
import { liveFrame, liveRow, liveSession, liveSpace } from '../support/liveFrame.ts'
import { goalRow, volumesAnswer } from '../support/volumesDouble.ts'
import { openReport, serve as serveAnalytics } from './analyticsPage.ts'
import { installBackend } from './backend.ts'
import { openBoard, openList, serve } from './boardPage.ts'
import { largeChainHere, serve as serveChain } from './chainFixtures.ts'
import { firstOnShow, openRequests } from './inboxPage.ts'
import { installLiveStreams } from './liveWorkPage.ts'
import { globalScope, spaceScope, workItemRef } from './planningFixtures.ts'
import { asked } from './questionBackend.ts'
import { openQuestion } from './questionPage.ts'
import { cardAnswer, STANDING_STEPS } from './served/cards.ts'
import { test } from './test.ts'

const CARD = serializePlatformRoute({
  module_id: 'planning',
  scope: spaceScope,
  entity: planningWorkItemEntity(workItemRef),
})
const at = (
  module_id: 'decisions' | 'planning' | 'settings' | 'volumes',
  scope: typeof globalScope | typeof spaceScope = globalScope,
) => serializePlatformRoute({ module_id, scope })

/** The leadings each size may take, in pixels; a mark inside a line sets solid at its own size. */
const LEADINGS: Record<string, number[]> = { 12: [16], 13: [13, 16, 20], 15: [24], 18: [24] }

/** Each text in sight: its size, its leading, whether a badge holds it, and its words. */
const texts = (page: Page) =>
  page.evaluate(() => {
    const found: {
      badge: boolean
      heading: string
      leading: number
      size: number
      words: string
    }[] = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const words = walker.currentNode.textContent?.trim()
      const holder = walker.currentNode.parentElement
      if (!words || !holder?.checkVisibility({ visibilityProperty: true })) continue
      if (holder.closest('.visually-hidden')) continue
      const range = document.createRange()
      range.selectNodeContents(walker.currentNode)
      if (range.getBoundingClientRect().width < 2) continue
      const style = getComputedStyle(holder)
      found.push({
        badge: holder.matches('.count-badge'),
        heading: holder.closest('h1, h2, h3')?.textContent?.trim() ?? '',
        leading: Number.parseFloat(style.lineHeight),
        size: Number.parseFloat(style.fontSize),
        words: words.slice(0, 40),
      })
    }
    return found
  })

/** The innermost rows of the lists and tables on the page, by what they are and how tall. */
const rows = (page: Page) =>
  page.evaluate(() =>
    [
      ...document.querySelectorAll(
        'li:not(:has(li)), tr, [role="option"], [role="menuitem"], [data-nav-conversation], [data-nav-space]',
      ),
    ]
      .filter((row) => row.checkVisibility() && row.getBoundingClientRect().height > 1)
      .map((row) => ({
        height: row.getBoundingClientRect().height,
        row: `${row.parentElement?.className} > ${row.className}`,
        words: (row.textContent ?? '').replaceAll(/\s+/gu, ' ').trim().slice(0, 40),
      })),
  )

/** The page keeps the scale, and at least `least` rows of it stand on the grid. */
async function expectScale(page: Page, info: TestInfo, screen: string, least: number) {
  await page.evaluate(() => document.fonts.ready)
  await page.mouse.move(0, 0)
  const read = await texts(page)
  const drawn = await rows(page)
  await info.attach(screen, {
    body: JSON.stringify({ read, drawn }, null, 1),
    contentType: 'application/json',
  })
  expect(read.length, `${screen}: texts`).toBeGreaterThan(5)
  const off = read.filter(
    ({ badge, leading, size }) =>
      !LEADINGS[size]?.some((step) => Math.abs(step - leading) < 0.01) || (size === 12 && !badge),
  )
  expect.soft(off, `${screen}: off the type scale`).toEqual([])
  expect(drawn.length, `${screen}: rows`).toBeGreaterThanOrEqual(least)
  const uneven = drawn.filter(({ height }) => Math.abs(height / 4 - Math.round(height / 4)) > 0.01)
  expect.soft(uneven, `${screen}: rows off the four-pixel grid`).toEqual([])
}

/**
 * The one text at the title's size is the open object's name. A section says its name in the
 * selected tab instead (`tabbed`), and nothing in it stands at the title's size.
 */
async function expectName(page: Page, name: string | RegExp, tabbed = false) {
  const read = await texts(page)
  const largest = new Set(read.filter(({ size }) => size === 18).map(({ heading }) => heading))
  expect([...largest]).toEqual(tabbed ? [] : [expect.stringMatching(name)])
  if (tabbed) await expect(page.getByRole('tab', { selected: true }).first()).toContainText(name)
}

const id = (tail: number) => `00000000-0000-4000-8000-${String(tail).padStart(12, '0')}`

for (const viewport of [
  { width: 1440, height: 900, listed: 1 },
  // A phone shows the question alone, its list a press away.
  { width: 390, height: 844, listed: 0 },
])
  test.describe(`at ${viewport.width}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem('valkama-locale', 'ru'))
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
    })

    test('the board and the list', async ({ page }, info) => {
      await installBackend(page)
      await serve(page)
      await openBoard(page, {})
      await expectScale(page, info, 'the board', 5)
      await openList(page)
      await expect(page.locator('.work-item-list tbody tr').first()).toBeVisible()
      await expectScale(page, info, 'the list', 5)
    })

    test('the card, its chain and its history', async ({ page }, info) => {
      await installBackend(page)
      await serveChain(page, largeChainHere())
      // Code in a line and a table in a text, the two that made a row a pixel or half of one off.
      await page.route('**/api/modules/planning/work-item?*', (route) =>
        route.fulfill({
          json: cardAnswer({
            description: ['| Полка | Мест |', '|---|---|', '| `A-1` | 3 |'].join('\n'),
            checklist: STANDING_STEPS.map((step) => ({ ...step, text: `${step.text}: C:/a/b.md` })),
          }),
        }),
      )
      await page.goto(CARD)
      await expect(page.locator('.drawer .card-facts')).toBeVisible()
      await expect(page.locator('.drawer .step-row .rich-reference')).toHaveCount(3)
      await expect(page.locator('.drawer .rich-table tr')).toHaveCount(2)
      await expectScale(page, info, 'the card', 1)
      await expectName(page, /\S/u)
      await page.locator('.drawer').getByRole('tab', { name: 'Связи', exact: true }).click()
      await expect(page.locator('.drawer [data-section="chain"]')).toBeVisible()
      await expectScale(page, info, 'the chain', 5)
    })

    test('the questions that wait', async ({ page }, info) => {
      const { card } = await openQuestion(page, [
        asked({ title: 'Какой образец взять' }),
        asked({ request_id: id(2), title: 'Какую полку занять' }),
      ])
      await expect(card.first()).toBeVisible()
      await page.keyboard.press('Escape')
      const section = await firstOnShow(await openRequests(page))
      await expect(section.locator('.request-title')).toBeVisible()
      await expectScale(page, info, 'the questions', viewport.listed)
      await expectName(page, /^Как/u)
    })

    test('the reports and the settings', async ({ page }, info) => {
      const now = new Date()
      const decisions = decisionsDouble(decisionsBack(12, new Date(now.getTime() - 60_000)))
      const goals = [2, 3].map((tail) =>
        goalRow({ reference: `MAIN-${tail}`, title: 'Обмерить гавань', total: 3, closed: 1 }),
      )
      await installBackend(page, { decisions: (query) => decisions.read(query) })
      const volumes = volumesAnswer({ categories: { active: 3 }, goals })
      await page.route('**/api/planning/volumes?*', (route) => route.fulfill({ json: volumes }))
      await page.goto(at('decisions'))
      await expect(page.locator('.decisions-page tbody > *').first()).toBeVisible()
      await expectScale(page, info, 'the decisions', 5)
      await expectName(page, 'Решения агентов', true)
      await page.goto(at('volumes', spaceScope))
      await expect(page.locator('[data-region="recent"]')).toBeVisible()
      await expectScale(page, info, 'the volumes', 5)
      await expectName(page, 'Объёмы', true)
      await page.goto(at('settings'))
      await expect(page.locator('.settings-group .settings-row').first()).toBeVisible()
      await expectScale(page, info, 'the settings', 0)
      await expectName(page, 'Настройки', true)
      const uneven = await page
        .locator('.settings-row')
        .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().height % 4))
      expect(uneven.length).toBeGreaterThan(3)
      expect(uneven.filter((rest) => rest !== 0)).toEqual([])
    })

    test('the analytics', async ({ page }, info) => {
      await serveAnalytics(page)
      const analytics = await openReport(page, viewport.width)
      await expect(analytics.locator('.analytics-panel')).toBeVisible()
      await expectScale(page, info, 'the analytics', 5)
      await expectName(page, 'Аналитика', true)
    })
  })

test('the conversations and the spaces of the left panel', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  const streams = await installLiveStreams(page)
  await page.goto(at('planning'))
  await expect.poll(() => streams.open()).toHaveLength(1)
  await streams.live(
    liveFrame([
      liveSpace(
        'ORCH',
        [
          liveRow('ORCH-11', { title: 'Полить', state: 'working' }),
          liveRow('ORCH-12', {
            title: 'Сверить остатки на складе с накладными за прошлую неделю',
            state: 'working',
            agents: 2,
          }),
        ],
        { name: 'Orchard', sessions: [liveSession(id(11), { title: 'Разбор заявок' })] },
      ),
    ]),
  )
  await expect(page.locator('[data-nav-conversation]')).toHaveCount(3)
  await expect(page.locator('[data-nav-space]')).toHaveCount(1)
  await expectScale(page, info, 'the left panel', 4)
})
