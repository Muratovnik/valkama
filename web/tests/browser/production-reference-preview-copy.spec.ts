/**
 * The card a reference shows says a refused copy as refused, and its text can be selected: the
 * press that starts a selection was refused so that focus would not move, and the card closed
 * under a drag that left it, and it copies its number and its address in either language and
 * width, from the pointer and from the keyboard. A copy lands in the page's clipboard
 * (`pageClipboard.ts`) and is read back from there; the one test that reads a copy back from the
 * system clipboard is in `production-reference-preview-copy-clipboard.spec.ts`.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { lastCopiedText, refuseClipboard } from './pageClipboard.ts'
import { selected, shown, WORDS } from './previewCopyPage.ts'
import {
  card,
  cardsAfterTheDelay,
  middle,
  ontoCard,
  openReported,
  reference,
  rest,
} from './previewPage.ts'
import { test } from './test.ts'
import { visibleCard } from './workspacePage.ts'

test.beforeEach(async ({ page }) => {
  // A card's delay runs on this clock (`cardsAfterTheDelay`), so a loaded machine moves no
  // verdict; until a test moves it, it keeps the wall clock's pace.
  await page.clock.install()
})

async function boxOf(locator: Locator) {
  const box = await locator.boundingBox()
  if (!box) throw new Error('Not on screen')
  return box
}

/**
 * From `link`, whose card is up, press in the card title's first words and drag to `to`, or along
 * them; the press stays down.
 */
async function dragOverTitle(page: Page, link: Locator, to?: { x: number; y: number }) {
  const box = await boxOf(card(page).locator('.preview-title'))
  await ontoCard(page, link, { x: box.x + 2, y: box.y + 8, steps: 6 })
  await page.mouse.down()
  await page.mouse.move(to?.x ?? box.x + 120, to?.y ?? box.y + 8, { steps: 8 })
}

test('a clipboard that refuses is said as refused, with a mark of its own', async ({ page }) => {
  await refuseClipboard(page)
  await shown(page)
  await page.getByRole('button', { name: WORDS.en.link, exact: true }).click()
  const note = card(page).locator('.identity-note')
  await expect(note).toContainText(WORDS.en.refused)
  await expect(note.locator('svg')).toHaveClass(/lucide-circle-alert/u)
})

test('its text can be selected with the pointer, in a colour that shows', async ({ page }) => {
  const { link } = await shown(page)
  const title = card(page).locator('.preview-title')
  await dragOverTitle(page, link)
  await page.mouse.up()
  expect(await selected(page)).toMatch(/\S{3}/u)
  await expect(card(page)).toBeVisible()
  const colours = await title.evaluate((element) => ({
    background: getComputedStyle(element, '::selection').backgroundColor,
    ground: getComputedStyle(element.closest('.reference-preview') as Element).backgroundColor,
  }))
  expect(colours.background).not.toBe('rgba(0, 0, 0, 0)')
  expect(colours.background).not.toBe(colours.ground)
})

test('a drag that ends outside keeps the card and the selection until a press elsewhere', async ({
  page,
}) => {
  const { drawer, entry, link } = await shown(page)
  const box = await boxOf(card(page))
  const outside = { x: box.x + box.width + 60, y: box.y + box.height + 60 }
  await dragOverTitle(page, link, outside)
  expect(await cardsAfterTheDelay(page)).toBe(1)
  await page.mouse.up()
  const words = await selected(page)
  expect(words).toMatch(/\S{3}/u)
  // A neighbouring reference normally takes over immediately. A selection keeps this one.
  const neighbour = await middle(reference(entry, 'MAIN-13'))
  await page.mouse.move(neighbour.x, neighbour.y)
  expect(await cardsAfterTheDelay(page)).toBe(1)
  await expect(card(page)).toContainText('MAIN-12')
  expect(await selected(page)).toBe(words)
  // The pointer wanders off, as a hand on its way to Ctrl+C does.
  await page.mouse.move(5, 5, { steps: 6 })
  expect(await cardsAfterTheDelay(page)).toBe(1)
  expect(await selected(page)).toBe(words)

  await drawer.getByRole('heading', { name: 'Discussion' }).click()
  await expect(card(page)).toHaveCount(0)
})

test('a drag with no selection that ends outside leaves as the pointer did', async ({ page }) => {
  const { link } = await shown(page)
  const box = await boxOf(card(page))
  // On the card's edge, where nothing is under the press to select.
  await ontoCard(page, link, { x: box.x + box.width - 2, y: box.y + 2, steps: 6 })
  await page.mouse.down()
  // Off the card and inside the window, on the page beside and under it: a drag that leaves the
  // window is one more way to end outside, not the one this holds.
  const end = { x: box.x - 200, y: box.y + box.height + 20 }
  const view = page.viewportSize() ?? { width: 0, height: 0 }
  expect(end.x > 0 && end.y < view.height, 'the drag ends inside the window').toBe(true)
  await page.mouse.move(end.x, end.y, { steps: 8 })
  await page.mouse.up()
  // The press on no text started no selection from the nearest letter, as the state's in the
  // card's corner once did, and nothing held the card up.
  expect(await selected(page)).toBe('')
  await expect(card(page)).toHaveCount(0)
})

test('a selection hands focus back to a draft at the next Tab, which stays in the drawer', async ({
  page,
}) => {
  const { drawer, entry } = await openReported(page)
  const draft = drawer.locator('.discussion-form').getByRole('textbox')
  await draft.fill('A draft in progress')
  await draft.focus()
  const link = reference(entry, 'MAIN-12')
  await rest(page, link)
  await expect(card(page)).toBeVisible()
  await dragOverTitle(page, link)
  await page.mouse.up()
  expect(await selected(page)).toMatch(/\S{3}/u)
  await page.keyboard.press('Tab')
  await expect(draft).toHaveValue('A draft in progress')
  await expect(
    visibleCard(page)
      .locator('.discussion-form')
      .getByRole('button', { name: 'Add note', exact: true }),
  ).toBeFocused()
})

for (const locale of ['en', 'ru'] as const) {
  for (const width of [1280, 390]) {
    test(`the card copies its number and its address and stays, ${locale} at ${width}px`, async ({
      page,
    }) => {
      const words = WORDS[locale]
      await shown(page, locale, width)
      const before = page.url()
      const note = card(page).locator('.identity-note')

      await page.getByRole('button', { name: words.copy, exact: true }).click()
      await expect.poll(() => lastCopiedText(page)).toBe('MAIN-12')
      await expect(note).toContainText(words.copied)
      await expect(card(page).locator('[role="status"]')).toHaveText(words.copied)

      await page.getByRole('button', { name: words.link, exact: true }).click()
      await expect.poll(() => lastCopiedText(page)).toBe(`${new URL(before).origin}/open/MAIN-12`)
      await expect(note).toContainText(words.linked)

      // It opened nothing and went nowhere.
      expect(page.url()).toBe(before)
      await expect(card(page)).toContainText('Keep the reader in place')
      const overflow = await card(page).evaluate((element) => {
        const { left, right } = element.getBoundingClientRect()
        return left < 0 || right > document.documentElement.clientWidth
      })
      expect(overflow).toBe(false)
    })
  }
}

// As stops of every reference, the two controls took two of each three presses of Tab on the way
// through a text full of numbers: they are entered from the reference with a key of their own.
test('Tab passes a reference by, and Alt+Down goes into its card and on from there', async ({
  page,
}) => {
  const { entry } = await openReported(page)
  const link = reference(entry, 'MAIN-12')
  await link.evaluate((element) => {
    const before = document.createElement('button')
    before.dataset.before = ''
    element.before(before)
  })
  await entry.locator('[data-before]').focus()
  await page.keyboard.press('Tab')
  await expect(link).toBeFocused()
  const copy = page.getByRole('button', { name: WORDS.en.copy, exact: true })
  const address = page.getByRole('button', { name: WORDS.en.link, exact: true })

  await expect(card(page)).toBeVisible()
  await expect(link).toHaveAttribute('aria-keyshortcuts', 'Alt+ArrowDown')
  await page.keyboard.press('Alt+ArrowDown')
  await expect(copy).toBeFocused()
  await page.keyboard.press('Enter')
  await expect.poll(() => lastCopiedText(page)).toBe('MAIN-12')
  await expect(card(page)).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(address).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(copy).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(link).toBeFocused()
  await expect(card(page)).toBeVisible()

  await page.keyboard.press('Tab')
  await expect(reference(entry, 'MAIN-13')).toBeFocused()
  await expect(card(page)).toContainText('MAIN-13')

  // Escape from inside closes the card alone, and focus stands on the reference again.
  await page.keyboard.press('Alt+ArrowDown')
  await page.keyboard.press('Escape')
  await expect(card(page)).toHaveCount(0)
  await expect(reference(entry, 'MAIN-13')).toBeFocused()
})
