/**
 * «Closed in 30 days, code not merged» on the Volumes page, at 1440, 1280, 1024 and 390px
 * in both languages: the number opens the closed cards whose code is not on the main branch, each with its
 * missing commits and the branches they are on, those closed earlier folded under the recent ones,
 * and a card's number opens the card as it does elsewhere. The open cards whose code is merged
 * stand between them, with their count under the number.
 * The oracle is DESIGN.md: a table whose columns do not fit its frame stands as a block a row
 * (Rows and tables), nothing scrolls sideways or stands past the frame, and closing a dialog
 * returns the focus to what opened it. The names run long, as branches made by an agent do.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import {
  stillOpenItem,
  unlandedAnswer,
  unlandedCommit,
  unlandedItem,
} from '../support/unlandedDouble.ts'
import { volumesAnswer } from '../support/volumesDouble.ts'
import { serveTask, shortfalls } from './analyticsPage.ts'
import { installBackend } from './backend.ts'
import { brokenWords } from './brokenWords.ts'
import { spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'

const WORDS = {
  en: {
    more: 'and 7 more',
    noBranch: 'on no branch',
    gone: '12 cards',
    open: 'Open, code merged: 1',
  },
  ru: {
    more: 'и ещё 7',
    noBranch: 'ни на одной ветке',
    gone: '12 карточек',
    open: 'Открыты, код слит: 1',
  },
} as const

const LONG_BRANCH =
  'worker/alpha-service-backend-volumes-read-counts-what-each-stage-spent-on-the-new-model'

const WORK = unlandedAnswer(
  [
    unlandedItem(
      'MAIN-264',
      'Move the volumes read onto the new work model and judge the estimates by the closed tasks of the alpha/beta/gamma service',
      [
        unlandedCommit(
          'abcdef0123456789',
          'fix(volumes): a goal of eight levels sums its stages and reports the tasks begun before usage was counted',
          [LONG_BRANCH, 'integration'],
          9,
        ),
        unlandedCommit('1234567890abcdef', 'test(volumes): the levels'),
      ],
    ),
    unlandedItem('MAIN-2', 'Fix the parser', [
      unlandedCommit('fedcba9876543210', 'fix: the parser', ['fix-parser']),
    ]),
    unlandedItem(
      'MAIN-1',
      'Read the record once',
      [unlandedCommit('0123456789abcdef', 'fix(hooks): read the record once')],
      '2026-01-01T09:30:00.000Z',
    ),
  ],
  [{ reason: 'gone', items: 12 }],
  2,
  [
    stillOpenItem(
      'MAIN-3',
      'Count the pages read beside the ones left in the reader of the alpha/beta/gamma service',
      ['0f1e2d3c4b5a6978', 'fix(reader): count the pages read beside the ones left'],
    ),
  ],
)

async function openPage(page: Page, width: number) {
  await installBackend(page)
  await page.route('**/api/planning/volumes?*', (route) =>
    route.fulfill({
      json: volumesAnswer({
        categories: { triage: 1234, ready: 345, active: 12, completed: 1234, cancelled: 99 },
        waiting: 23,
        unattached: 1234,
      }),
    }),
  )
  await page.setViewportSize({ width, height: 900 })
  await page.goto(serializePlatformRoute({ module_id: 'volumes', scope: spaceScope, state: {} }))
}

/** How far the cells of the list reach past the dialog's own frame, the widest of them. */
const pastFrame = (page: Page) =>
  page.getByRole('dialog').evaluate((dialog) => {
    const frame = dialog.getBoundingClientRect()
    const cells = [...dialog.querySelectorAll('[data-unlanded] th, [data-unlanded] td')]
    return {
      cells: cells.length,
      past: Math.max(...cells.map((cell) => cell.getBoundingClientRect().right - frame.right)),
    }
  })

for (const lang of ['en', 'ru'] as const)
  for (const width of [1440, 1280, 1024, 390])
    test.describe(`Closed in 30 days, code not merged, ${lang} at ${width}px`, () => {
      test.use({ locale: lang === 'ru' ? 'ru-RU' : 'en-US' })
      const words = WORDS[lang]

      test('the number opens the cards, their commits and branches', async ({ page }, info) => {
        await openPage(page, width)
        await page.route('**/api/planning/commits/unlanded?*', (route) =>
          route.fulfill({ json: WORK }),
        )
        await page.reload()
        const number = page.locator('[data-number="unlanded"]')
        await expect(number.locator('[data-part="figure"]')).toHaveText('2')
        const parts = await shortfalls(page, '[data-number] [data-part]')
        // Eleven labels and figures, the ages of three open categories and of the oldest question,
        // and the open cards.
        expect(parts).toHaveLength(27)
        expect(parts.filter((part) => part.short > 0.5)).toEqual([])
        await expect(number.locator('[data-part="under"]')).toHaveText(words.open)
        expect(await brokenWords(page, '[data-number] [data-part]')).toEqual([])
        await page.screenshot({ path: info.outputPath('numbers.png'), animations: 'disabled' })

        await number.focus()
        await page.keyboard.press('Enter')
        const first = page.locator('[data-unlanded="MAIN-264"]')
        await expect(first.locator('[data-commit]')).toHaveCount(2)
        await expect(first).toContainText(LONG_BRANCH)
        await expect(first).toContainText(words.more)
        await expect(first).toContainText(words.noBranch)
        await expect(page.locator('[data-reason="gone"]')).toContainText(words.gone)
        await expect(page.locator('.volumes-unlanded')).toHaveAttribute(
          'data-fit',
          width === 390 ? 'stack' : 'one',
        )
        const reach = await pastFrame(page)
        // The three cells of the folded card are in the document too.
        expect(reach.cells).toBe(14)
        expect(reach.past).toBeLessThanOrEqual(0)
        const open = page.getByRole('dialog').locator('[data-region="still-open"]')
        await expect(open.locator('[data-unlanded="MAIN-3"]').getByRole('link')).toBeVisible()
        await expect(open).toContainText('0f1e2d3c')
        await page.screenshot({ path: info.outputPath('list.png'), animations: 'disabled' })

        // The card closed earlier is out of sight until its part is opened from the keyboard.
        const older = page.locator('[data-unlanded="MAIN-1"]')
        await expect(older).toBeHidden()
        const fold = page.locator('[data-region="unlanded-older"]').getByRole('button')
        await fold.focus()
        await page.keyboard.press('Enter')
        await expect(older).toBeVisible()
        await expect(fold).toHaveAttribute('aria-expanded', 'true')
        const opened = await pastFrame(page)
        expect(opened.cells).toBe(14)
        expect(opened.past).toBeLessThanOrEqual(0)
        await page.screenshot({ path: info.outputPath('older.png'), animations: 'disabled' })

        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(number).toBeFocused()
      })
    })

/** How the cells of the list stand and whether a table's own frame cuts its rows. */
const standing = (page: Page) =>
  page.getByRole('dialog').evaluate((dialog) => {
    const cells = [...dialog.querySelectorAll('[data-unlanded] th, [data-unlanded] td')]
    const frames = [...dialog.querySelectorAll('[data-region="table-frame"]')]
    return {
      cells: cells.length,
      starts: new Set(cells.map((cell) => Math.round(cell.getBoundingClientRect().left))).size,
      cut: frames.map((frame) => frame.scrollHeight - frame.clientHeight),
    }
  })

for (const { width, starts } of [
  { width: 1024, starts: 3 },
  { width: 390, starts: 1 },
])
  test(`both parts of a long list are read to their end by one scroll at ${width}px`, async ({
    page,
  }) => {
    const cards = Array.from({ length: 80 }, (_, at) =>
      unlandedItem(`MAIN-${200 - at}`, `Card ${200 - at}`, [
        unlandedCommit('fedcba9876543210', 'fix: the parser', ['fix-parser']),
      ]),
    )
    await openPage(page, width)
    await page.route('**/api/planning/commits/unlanded?*', (route) =>
      route.fulfill({ json: unlandedAnswer(cards, [{ reason: 'gone', items: 12 }], 40) }),
    )
    await page.reload()
    await page.locator('[data-number="unlanded"]').click()
    await page.locator('[data-region="unlanded-older"]').getByRole('button').click()
    // Every cell starts a line of its own in a block, and its column where there are columns.
    await expect.poll(() => standing(page)).toEqual({ cells: 240, starts, cut: [0, 0] })
    for (const reference of ['MAIN-161', 'MAIN-121']) {
      const card = page.locator(`[data-unlanded="${reference}"]`)
      await card.scrollIntoViewIfNeeded()
      await expect(card).toBeInViewport({ ratio: 1 })
    }
  })

test('a card’s number opens the card, and the list is there on the way back', async ({ page }) => {
  await openPage(page, 1440)
  await serveTask(page)
  await page.route('**/api/planning/commits/unlanded?*', (route) => route.fulfill({ json: WORK }))
  await page.reload()
  await page.locator('[data-number="unlanded"]').click()
  await page.locator('[data-unlanded="MAIN-264"]').getByRole('link').click()
  const tabs = page.getByRole('tab')
  await expect(tabs.filter({ hasText: 'MAIN-264' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await tabs.filter({ hasText: 'Volumes' }).click()
  await expect(page.locator('[data-unlanded="MAIN-264"]')).toBeVisible()
})
