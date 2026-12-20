import { expect } from '@playwright/test'

import { aCardAsking, HUB_TITLE, LINK, linkIn } from './documentBackend.ts'
import {
  CARD_TITLE,
  expectWidth,
  inWindow,
  leading,
  openBesideCard,
  paneOf,
  readingTabs,
  samePlace,
  settled,
  shot,
  tabBackThrough,
  WINDOW,
} from './documentBeside.ts'
import { copiedTexts } from './pageClipboard.ts'
import { test } from './test.ts'
import { paneCommand } from './workspacePage.ts'

/**
 * A document beside what it was opened from, in the built app with the real keyboard: the
 * window the desktop app opens at, then either side of the width it needs. Where it stands
 * is measured, and what the keys do is what they do in the browser.
 */

test('from a card: beside it, at the anchor, F6 between them, and Escape one at a time', async ({
  page,
}) => {
  const { drawer, comment } = await openBesideCard(page)
  await comment.fill('Half a thought')
  const link = linkIn(drawer, LINK)
  await link.focus()
  await page.keyboard.press('Enter')

  const { pane, body, title, target } = paneOf(page)
  await expect(title).toHaveText('The migration plan')
  await expect(target).toContainText('The target')
  await expect(target).toBeFocused()
  await expect(target).toBeInViewport()
  await expect.poll(() => body.evaluate((node) => node.scrollTop)).toBeGreaterThan(0)
  await shot(page, 'beside-card-1500')

  await settled(drawer)
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(readingTabs(page).card).toHaveAttribute('aria-selected', 'true')
  await expect(readingTabs(page).plan).toBeVisible()
  await expect(page.locator('.document-drawer')).toHaveCount(0)
  await expect(drawer).not.toHaveAttribute('inert', '')
  const cardBox = await inWindow(page, page.getByRole('region', { name: CARD_TITLE }))
  const paneBox = await inWindow(page, pane)
  const grip = await inWindow(page, paneOf(page).edge)
  // The card stays in its own group. The document shares the board's group.
  expect(paneBox?.x).toBe(260)
  expect((paneBox?.x ?? 0) + (paneBox?.width ?? 0)).toBe(grip?.x)
  expect(grip?.width).toBe(12)
  expect((grip?.x ?? 0) + (grip?.width ?? 0)).toBe(cardBox?.x)
  expect((cardBox?.x ?? 0) + (cardBox?.width ?? 0)).toBe(WINDOW.width)
  expect(cardBox?.y).toBe(paneBox?.y)
  expect(cardBox?.height).toBe(paneBox?.height)

  // F6 goes to where focus was, and back to where it came from.
  await page.keyboard.press('F6')
  await expect(link).toBeFocused()
  await page.keyboard.press('Shift+F6')
  await expect(target).toBeFocused()

  await page.keyboard.press('Escape')
  await expect(pane).toHaveCount(0)
  await expect(page.locator('[data-workspace-link]')).toHaveCount(0)
  await expect(link).toBeFocused()
  await expect(comment).toHaveValue('Half a thought')
  await expect(drawer).toBeVisible()

  // The next Escape is the card's own close, which asks about the draft first and keeps it.
  await page.keyboard.press('Escape')
  await expect(drawer.getByRole('button', { name: 'Discard', exact: true })).toBeVisible()
  await expect(comment).toHaveValue('Half a thought')
  await drawer.getByRole('button', { name: 'Discard', exact: true }).click()
  await expect(drawer).toHaveCount(0)
})

test('with no draft the next Escape closes the card, and the document already went', async ({
  page,
}) => {
  const { drawer } = await openBesideCard(page)
  await linkIn(drawer, LINK).click()
  const { pane, target } = paneOf(page)
  await expect(target).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(pane).toHaveCount(0)
  await expect(page.locator('[data-workspace-link]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
})

test('Escape in the card closes it and leaves the document open', async ({ page }) => {
  const { drawer } = await openBesideCard(page)
  const link = linkIn(drawer, LINK)
  await link.click()
  const { pane, target } = paneOf(page)
  await expect(target).toBeFocused()
  await page.keyboard.press('F6')
  await expect(link).toBeFocused()
  // F6 is a key that moves focus, so the link's hint shows, and Escape closes that hint alone.
  await expect(page.getByRole('tooltip')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  await expect(pane).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
  await expect(pane).toBeVisible()
  await expect(readingTabs(page).plan).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('[data-workspace-tabs]')).toHaveCount(1)
  await expect(paneOf(page).edge).toHaveCount(0)
  await expect(pane).toBeVisible()
})

test('a blocked window keeps the document beside the card, at the same place', async ({ page }) => {
  const { drawer, comment } = await openBesideCard(page)
  await comment.fill('Half a thought')
  const link = linkIn(drawer, LINK)
  await link.click()
  const { pane, target, body } = paneOf(page)
  await expect(target).toBeFocused()
  const before = await body.evaluate((node) => node.scrollTop)
  await page.clock.install()
  await page.evaluate(() => {
    const opened: unknown[][] = []
    Object.assign(window, { opened })
    window.open = (...args: unknown[]) => (opened.push(args), null)
  })
  await pane.getByRole('button', { name: 'Open in a new window' }).click()
  const asked = await page.evaluate(() => (window as unknown as { opened: string[][] }).opened)
  expect(asked).toHaveLength(1)
  expect(asked[0]?.[0]).toContain('/doc?')
  expect(asked[0]?.[2]).toBe('noopener')
  await page.clock.fastForward(5100)
  await expect(pane.getByText(/Check whether pop-ups are allowed/u)).toBeVisible()
  await expect(target).toBeInViewport()
  expect(await body.evaluate((node) => node.scrollTop)).toBe(before)
  await page.keyboard.press('Escape')
  await expect(pane).toHaveCount(0)
  await expect(page.locator('[data-workspace-link]')).toHaveCount(0)
  await expect(link).toBeFocused()
  await expect(comment).toHaveValue('Half a thought')
  await expect(drawer).toBeVisible()
})

test('Tab crosses both panes and reaches the workspace divider', async ({ page }) => {
  const { drawer } = await openBesideCard(page)
  await linkIn(drawer, LINK).click()
  const { edge, pane, target } = paneOf(page)
  await expect(target).toBeFocused()

  await edge.focus()
  await page.keyboard.press('Shift+Tab')
  await expect(pane.locator(':focus')).toHaveCount(1)
  await page.keyboard.press('Tab')
  await expect(edge).toBeFocused()

  await page.keyboard.press('Shift+Tab')
  await tabBackThrough(page, pane)
  await expect(drawer.locator(':focus')).toHaveCount(1)
  await page.keyboard.press('Tab')
  await expect(pane.locator(':focus')).toHaveCount(1)
})

test('from the questions waiting for an answer: beside the dialog, and nothing in it sends', async ({
  page,
}) => {
  await page.setViewportSize(WINDOW)
  const { drawer, requests } = await aCardAsking(page, `Read \`${LINK}\` first.`)
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
  await page.getByRole('button', { name: /^Needs my answer/u }).click()
  const hub = page.getByRole('dialog', { name: HUB_TITLE })
  await settled(hub)
  const link = linkIn(hub, LINK)
  await link.focus()
  await page.keyboard.press('Enter')

  const { pane, title, target, close } = paneOf(page)
  const edge = page.getByRole('separator', { name: /^Document(?: width$|: )/u })
  await expect(target).toBeFocused()
  await expect(page.getByRole('dialog')).toHaveCount(1)
  await expect(page.getByRole('region', { name: HUB_TITLE })).toBeVisible()
  await shot(page, 'beside-questions-1500')

  await settled(hub)
  // The pair stands centred, with the dialog at its own width.
  const dialog = await inWindow(page, page.getByRole('region', { name: HUB_TITLE }))
  const paneBox = await inWindow(page, pane)
  expect(dialog?.width).toBe(640)
  const left = dialog?.x ?? 0
  const right = WINDOW.width - (paneBox?.x ?? 0) - (paneBox?.width ?? 0)
  expect(Math.abs(left - right)).toBeLessThanOrEqual(1)
  // Their heads are level.
  expect(dialog?.y).toBe(paneBox?.y)

  // A press on anything in the document answers nothing.
  const sent = requests.writes.length
  await pane.getByRole('button', { name: 'Refresh' }).click()
  await pane.getByRole('button', { name: 'Copy the path docs/plan.md' }).click()
  // The path went to the page's clipboard (`pageClipboard.ts`), not to the system's.
  await expect.poll(() => copiedTexts(page)).toEqual(['docs/plan.md'])
  await edge.focus()
  await page.keyboard.press('ArrowLeft')
  await title.click()
  expect(requests.writes).toHaveLength(sent)

  await close.click()
  await expect(pane).toHaveCount(0)
  await expect(link).toBeFocused()
  await expect(hub).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(hub).toHaveCount(0)
})

test('narrowing keeps the focused document, the draft and the reading place', async ({ page }) => {
  const { drawer, comment } = await openBesideCard(page)
  await comment.fill('Half a thought')
  await linkIn(drawer, LINK).click()
  const { pane, body, title, target, edge } = paneOf(page)
  const { card, plan } = readingTabs(page)
  await expect(target).toBeFocused()
  await body.evaluate((node) => node.scrollTo({ top: node.scrollTop + 170 }))
  const before = await leading(body)

  await page.setViewportSize({ width: 950, height: 900 })
  await expect(page.locator('[data-navigation="top"]')).toBeVisible()
  await expect(edge).toBeVisible()
  await expect(pane).toBeVisible()
  await expect(comment).toHaveValue('Half a thought')
  await samePlace(body, before)

  await page.setViewportSize({ width: 731, height: 900 })
  await expect(edge).toHaveCount(0)
  await expect(plan).toHaveAttribute('aria-selected', 'true')
  await expect(card).toHaveAttribute('aria-selected', 'false')
  await expect(drawer).toBeHidden()
  await samePlace(body, before)
  await card.click()
  await expect(card).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('[data-workspace-link]')).toBeAttached()
  await expect(pane).toBeHidden()
  await expect(comment).toHaveValue('Half a thought')
  await plan.click()
  await expect(plan).toHaveAttribute('aria-selected', 'true')
  await expect(drawer).toBeHidden()
  await expect(drawer.locator('.discussion-form textarea')).toHaveValue('Half a thought')
  await expect(title).toHaveText('The migration plan')
  await samePlace(body, before)
  await expect(target).toContainText('The target')
  // The target has scrolled out of view. Focusing it would bring it back into view.
  await body.focus()
  await page.keyboard.press('F6')
  await expect(body).toBeFocused()
  await samePlace(body, before)
  await shot(page, 'document-tab-731')

  await card.click()
  await page.setViewportSize(WINDOW)
  await expect(edge).toBeVisible()
  await expect(title).toHaveText('The migration plan')
  await samePlace(body, before)
  await expect(comment).toHaveValue('Half a thought')
  await target.focus()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-workspace-link]')).toHaveCount(0)
  await expect(linkIn(drawer, LINK)).toBeFocused()
})

test('after moving to a single pane Escape still finds the opening link', async ({ page }) => {
  const { drawer } = await openBesideCard(page)
  const link = linkIn(drawer, LINK)
  await link.click()
  await expect(paneOf(page).target).toBeFocused()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(paneOf(page).edge).toHaveCount(0)
  await readingTabs(page).plan.click()
  await expect(paneOf(page).target).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-workspace-link]')).toHaveCount(0)
  await expect(link).toBeFocused()
})

test.describe('when navigation and a document compete for space', () => {
  test('two 360px panes and their divider fit at 992px', async ({ page }) => {
    await page.setViewportSize({ width: 992, height: 900 })
    const { drawer } = await aCardAsking(page, `Read \`${LINK}\` first.`)
    await linkIn(drawer, LINK).click()
    const { pane, edge, target } = paneOf(page)
    await expect(target).toBeFocused()
    await expect(edge).toBeVisible()
    await expect(page.locator('[data-navigation="side"]')).toBeVisible()
    await expectWidth(page, drawer, 360)
    await expectWidth(page, pane, 360)
    await shot(page, 'beside-card-threshold')
  })

  test('the navigation stays above the board and card at 991px until the groups join', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 991, height: 900 })
    const { drawer } = await aCardAsking(page, `Read \`${LINK}\` first.`)
    const link = linkIn(drawer, LINK)
    await link.click()
    await expect(paneOf(page).target).toBeFocused()
    await expect(page.locator('[data-navigation="top"]')).toBeVisible()
    await expect(paneOf(page).edge).toBeVisible()
    await expect(readingTabs(page).card).toHaveAttribute('aria-selected', 'true')
    await expect(drawer).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(link).toBeFocused()
    await expect(page.locator('.work-item-board')).toBeVisible()
    await expect(page.locator('[data-navigation="top"]')).toBeVisible()
    await paneCommand(page, 'Show one pane')
    await expect(page.locator('[data-navigation="side"]')).toBeVisible()
  })

  test('the document takes the selected tab at 731px', async ({ page }) => {
    await page.setViewportSize({ width: 731, height: 900 })
    const { drawer } = await aCardAsking(page, `Read \`${LINK}\` first.`)
    await linkIn(drawer, LINK).click()
    await expect(paneOf(page).target).toBeFocused()
    await expect(readingTabs(page).plan).toHaveAttribute('aria-selected', 'true')
    await expect(drawer).toBeAttached()
    await expect(drawer).toBeHidden()
    await expect(paneOf(page).edge).toHaveCount(0)
  })
})

test('dragging the divider resizes both panes continuously and keeps the new widths', async ({
  page,
}) => {
  const { drawer } = await openBesideCard(page)
  await linkIn(drawer, LINK).click()
  const { pane, edge, target } = paneOf(page)
  await expect(target).toBeFocused()
  const grip = await inWindow(page, edge)
  const x = (grip?.x ?? 0) + 6
  await page.mouse.move(x, 500)
  await page.mouse.down()
  await page.mouse.move(x + 40, 500, { steps: 4 })
  await expect(edge).toHaveAttribute('aria-valuenow', '654')
  await expectWidth(page, pane, 654)
  await expectWidth(page, drawer, 574)
  await page.mouse.up()
  await expect(edge).toHaveAttribute('aria-valuenow', '654')
  await expect(target).toBeInViewport()
})
