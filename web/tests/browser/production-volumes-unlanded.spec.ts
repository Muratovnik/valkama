/**
 * «Closed, code not merged» on the Volumes page, at 1440, 1024 and 390px in both languages: the
 * number opens the closed cards whose code is not on the main branch, each with its missing
 * commits and the branches they are on, and a card's number opens the card as it does elsewhere.
 * The oracle is DESIGN.md: a table whose columns do not fit its frame stands as a block a row
 * (Rows and tables), nothing scrolls sideways or stands past the frame, and closing a dialog
 * returns the focus to what opened it. The names run long, as branches made by an agent do.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { unlandedAnswer, unlandedCommit, unlandedItem } from '../support/unlandedDouble.ts'
import { volumesAnswer } from '../support/volumesDouble.ts'
import { serveTask, shortfalls } from './analyticsPage.ts'
import { installBackend } from './backend.ts'
import { spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'

const WORDS = {
  en: { more: 'and 7 more', noBranch: 'on no branch', gone: '12 cards' },
  ru: { more: 'и ещё 7', noBranch: 'ни на одной ветке', gone: '12 карточек' },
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
  ],
  [{ reason: 'gone', items: 12 }],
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
  for (const width of [1440, 1024, 390])
    test.describe(`Closed, code not merged, ${lang} at ${width}px`, () => {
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
        // Eleven labels and figures, the ages of three open categories and of the oldest question.
        expect(parts).toHaveLength(26)
        expect(parts.filter((part) => part.short > 0.5)).toEqual([])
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
        expect(reach.cells).toBe(8)
        expect(reach.past).toBeLessThanOrEqual(0)
        await page.screenshot({ path: info.outputPath('list.png'), animations: 'disabled' })

        await page.keyboard.press('Escape')
        await expect(page.getByRole('dialog')).toHaveCount(0)
        await expect(number).toBeFocused()
      })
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
