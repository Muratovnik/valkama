/**
 * The menu of a card and of a goal on the graph. The oracle is what a person asks for there: the
 * right button, the keyboard and a held finger open one menu at the card, near and far out, while
 * the empty field keeps the browser's own; a chain chosen in it narrows the field with the card in
 * focus; a link is made by pointing at the other task, says so and can be undone; the number, the
 * address and the pin go where the card's own controls put them.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { busyFrame, liveRow } from '../support/liveFrame.ts'
import { installBackend } from './backend.ts'
import { graphRoute, routeState, serve, smallChain } from './chainFixtures.ts'
import { camera, fitWhole, openBroadField, zoomOutUnder } from './graphFieldCamera.ts'
import { expectFolded, framesThat } from './graphFrames.ts'
import { holdBack } from './heldWrite.ts'
import { installLiveStreams, servePins } from './liveWorkPage.ts'
import { copiedTexts } from './pageClipboard.ts'
import { test } from './test.ts'

/** Found on the way and filed under nothing, both open. */
const FOUND = 'MAIN-1105'
const OTHER = 'MAIN-1107'
/** Work under the root, open. */
const CHILD = 'MAIN-1006'
const ROOT = 'MAIN-264'

const card = (page: Page, reference: string) =>
  page.locator(`.graph-flow .flow-node-card[aria-label^="${reference} "]`)
const menuOf = (page: Page, reference: string) =>
  page.getByRole('menu', { name: `Actions of ${reference}` })

async function openGraph(page: Page, size = { width: 1280, height: 900 }) {
  await page.setViewportSize(size)
  await installBackend(page)
  const { chain, items, edges } = smallChain()
  await serve(page, chain, items, edges)
  await page.goto(graphRoute({}))
  await expect(page.locator('.graph-canvas')).toHaveClass(/settled/u)
  if (size.width > 600) await fitWhole(page)
}

/** Time for a still finger to have opened the menu: nothing on the page says it did not. */
const longerThanAHold = (page: Page) =>
  page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 700)))

async function boxOf(target: Locator) {
  const box = await target.boundingBox()
  if (!box) throw new Error('the target is drawn')
  return box
}

async function middle(target: Locator) {
  const box = await boxOf(target)
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/** What the page sent to make or remove a link, each answered as the store answers one. */
async function linkWrites(page: Page, refuse = false) {
  const sent: Record<string, unknown>[] = []
  await page.route('**/api/planning/work-item/link', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>
    sent.push(body)
    return refuse && sent.length === 1
      ? route.fulfill({
          status: 409,
          json: { error: { code: 'invalid_request', message: 'A link the store does not hold.' } },
        })
      : route.fulfill({
          json: { from: FOUND, to: OTHER, kind: body.kind, removed: body.remove === true },
        })
  })
  return sent
}

async function startLink(page: Page, verb: string, from = FOUND) {
  await card(page, from).click({ button: 'right' })
  await menuOf(page, from).getByRole('menuitem', { name: 'Link with a task' }).press('ArrowRight')
  await page.getByRole('menuitem', { name: verb, exact: true }).press('Enter')
  await expect(page.locator('.graph-link-words')).toContainText(from)
}

test('the right button opens a card’s menu, and the empty field keeps the browser’s', async ({
  page,
}) => {
  await openGraph(page)
  await page.evaluate(() => {
    const seen: boolean[] = []
    Object.assign(window, { seenMenus: seen })
    window.addEventListener('contextmenu', (event) => seen.push(event.defaultPrevented))
  })
  const point = await middle(card(page, FOUND))
  await page.mouse.click(point.x, point.y, { button: 'right' })
  const menu = menuOf(page, FOUND)
  await expect(menu).toBeVisible()
  const box = await menu.boundingBox()
  expect(Math.abs((box?.x ?? 0) - point.x)).toBeLessThanOrEqual(12)
  await expect(menu).toContainText('Open the card')
  // The item is named as its card names it: its state is the mark every surface draws.
  await expect(menu.locator('.semantic-state')).toHaveText('Backlog')
  await expect(menu).not.toContainText(`${FOUND} · `)
  // The field stands still under it, and Escape gives the card the focus.
  const before = await camera(page)
  await page.mouse.wheel(0, 300)
  expect(await camera(page)).toEqual(before)
  await page.keyboard.press('Escape')
  await expect(menu).toBeHidden()
  await expect(card(page, FOUND)).toBeFocused()
  await expect(page.locator('.drawer')).toHaveCount(0)

  const field = await boxOf(page.locator('.graph-flow'))
  await page.mouse.click(field.x + 3, field.y + field.height - 3, { button: 'right' })
  await expect(page.getByRole('menu')).toHaveCount(0)
  expect(
    await page.evaluate(() => (window as never as { seenMenus: boolean[] }).seenMenus),
  ).toEqual([true, false])
})

test('the keyboard opens the menu under the card and comes back to it', async ({ page }) => {
  await openGraph(page)
  await card(page, FOUND).focus()
  await page.keyboard.press('Shift+F10')
  const menu = menuOf(page, FOUND)
  await expect(menu).toBeVisible()
  const [at, under] = await Promise.all([card(page, FOUND).boundingBox(), menu.boundingBox()])
  expect(under?.x).toBeCloseTo(at?.x ?? 0, -1)
  await expect(menu.getByRole('menuitem').first()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(card(page, FOUND)).toBeFocused()
  await page.keyboard.press('Shift+F10')
  await page.keyboard.press('Enter')
  await expect(page.locator('.drawer')).toContainText(FOUND)
})

test('the sign at a card under the mouse opens the same menu', async ({ page }) => {
  await openGraph(page)
  await card(page, FOUND).hover()
  await page.getByRole('button', { name: `Actions of ${FOUND}` }).click()
  await expect(menuOf(page, FOUND)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(card(page, FOUND)).toBeFocused()
})

test('the menu copies the number and the address, and pins the task, saying each', async ({
  page,
}) => {
  const streams = await installLiveStreams(page)
  const frame = busyFrame()
  frame.spaces[0].rows.push(liveRow(FOUND, { state: 'working', title: 'Found on the way' }))
  await openGraph(page)
  const pins = await servePins(page, () => frame)
  await streams.live(frame)
  const choose = async (role: 'menuitem' | 'menuitemcheckbox', name: string) => {
    await card(page, FOUND).click({ button: 'right' })
    await menuOf(page, FOUND).getByRole(role, { name, exact: true }).click()
  }
  await choose('menuitem', `Copy ${FOUND}`)
  const notice = page.locator('.notice-message')
  await expect(notice).toHaveText(`${FOUND} copied`)
  await choose('menuitem', 'Copy the link')
  await expect(notice).toHaveText('Link copied')
  expect(await copiedTexts(page)).toEqual([FOUND, `${new URL(page.url()).origin}/open/${FOUND}`])
  await choose('menuitemcheckbox', 'Pin to the top')
  await expect.poll(() => pins).toEqual([{ id: FOUND, pinned: true, turns: true }])
  await expect(notice).toContainText(FOUND)
})

test('a goal has a menu by its header, and far out by its ground, which folds it', async ({
  page,
}) => {
  await openBroadField(page, 1280)
  const open = page
    .locator(framesThat('open'))
    .filter({ has: page.locator('button.graph-frame-open') })
    .first()
  const id = await open.getAttribute('data-frame')
  const header = page.locator(`[data-walk-target="frame:${id}"]`)
  await header.focus()
  await page.keyboard.press('Shift+F10')
  await expect(page.getByRole('menuitem', { name: 'Fold', exact: true })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(header).toBeFocused()

  await zoomOutUnder(page, 0.25)
  const far = page.locator(`.graph-frame[data-frame="${id}"]`)
  const box = await boxOf(far)
  // A corner of the ground, clear of its header and of the cards on it.
  await page.mouse.click(box.x + box.width - 2, box.y + box.height - 2, { button: 'right' })
  await page.getByRole('menuitem', { name: 'Fold', exact: true }).click()
  await expectFolded(far)
})

test('a chain chosen in the menu narrows the field with the card in focus, and Back leaves it', async ({
  page,
}) => {
  await openGraph(page)
  await card(page, CHILD).click({ button: 'right' })
  await menuOf(page, CHILD).getByRole('menuitem', { name: 'Show a chain' }).press('ArrowRight')
  await page.getByRole('menuitem', { name: new RegExp(`^${ROOT}`, 'u') }).press('Enter')
  await expect(page.locator('.graph-chip').first()).toContainText(ROOT)
  expect(routeState(page)).toMatchObject({ chain: ROOT, chain_scope: 'chain', view: 'graph' })
  await expect(card(page, CHILD)).toBeInViewport({ ratio: 1 })
  await expect(card(page, CHILD)).toBeFocused()
  await page.goBack()
  await expect(page.locator('.graph-chip')).toHaveCount(0)
})

test('a chain that takes its time still gives the card the focus the menu left', async ({
  page,
}) => {
  await openGraph(page)
  const chain = holdBack()
  await page.route('**/api/planning/work-item/chain?*', async (route) => {
    await chain.held
    await route.fallback()
  })
  await card(page, CHILD).click({ button: 'right' })
  await menuOf(page, CHILD).getByRole('menuitem', { name: 'Show a chain' }).press('ArrowRight')
  await page.getByRole('menuitem', { name: new RegExp(`^${ROOT}`, 'u') }).press('Enter')
  // The card is redrawn, and the page has given its focus a place to wait on.
  await expect(page.locator('.focus-landing')).toBeFocused()
  chain.release()
  await expect(card(page, CHILD)).toBeFocused()
})

test('a link is made by pointing at the other task, says so and is undone', async ({ page }) => {
  await openGraph(page)
  const sent = await linkWrites(page, true)
  await startLink(page, 'Blocks')
  // The task itself is no other end, and says why.
  await card(page, FOUND).click()
  await expect(page.locator('.notice')).toContainText('not linked with itself')
  expect(sent).toEqual([])
  // A refusal keeps the question, so the next press tries again.
  await card(page, OTHER).click()
  await expect(page.locator('.notice')).toContainText('The service refused this action')
  await expect(page.locator('.graph-link-words')).toContainText(FOUND)
  await card(page, OTHER).click()
  await expect(page.locator('.notice')).toContainText(`${FOUND} blocks ${OTHER}`)
  await expect(page.locator('.graph-link-words')).toBeEmpty()
  await expect(page.locator('.drawer')).toHaveCount(0)
  await page.locator('.notice').getByRole('button', { name: 'Undo' }).click()
  await expect(page.locator('.notice')).toContainText('is removed')
  expect(sent.map(({ kind, remove }) => ({ kind, remove }))).toEqual([
    { kind: 'blocks', remove: undefined },
    { kind: 'blocks', remove: undefined },
    { kind: 'blocks', remove: true },
  ])
  expect(sent[1].id).toBe(sent[2].id)
})

test('Escape leaves a link unmade, and its other end can be found by title', async ({ page }) => {
  await openGraph(page)
  const sent = await linkWrites(page)
  await startLink(page, 'Blocks')
  await page.keyboard.press('Escape')
  await expect(page.locator('.graph-link-words')).toBeEmpty()
  await startLink(page, 'Is blocked by', ROOT)
  await page.getByRole('button', { name: 'Find by title' }).click()
  await expect(page.getByRole('dialog', { name: 'Related task' })).toBeVisible()
  expect(sent).toEqual([])
})

test.describe('under a finger', () => {
  test.use({ hasTouch: true })

  test('a held finger opens the menu, whole on a phone, and lifting it opens no card', async ({
    page,
  }) => {
    await openGraph(page, { width: 390, height: 844 })
    // Focus brings the card into the phone's window.
    await card(page, FOUND).focus()
    const point = await middle(card(page, FOUND))
    const client = await page.context().newCDPSession(page)
    const touch = (type: string, points: { x: number; y: number }[]) =>
      client.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: points })
    // A finger that slips pans and opens nothing.
    await touch('touchStart', [point])
    await touch('touchMove', [{ x: point.x + 30, y: point.y }])
    await longerThanAHold(page)
    await touch('touchEnd', [])
    await expect(page.getByRole('menu')).toHaveCount(0)

    const held = await middle(card(page, FOUND))
    await touch('touchStart', [held])
    const menu = menuOf(page, FOUND)
    await expect(menu).toBeVisible()
    await touch('touchEnd', [])
    await expect(menu).toBeVisible()
    await expect(page.locator('.drawer')).toHaveCount(0)
    const rows = await menu
      .getByRole('menuitem')
      .evaluateAll((all) => all.map((row) => row.getBoundingClientRect().height))
    expect(rows.length).toBeGreaterThanOrEqual(4)
    for (const height of rows) expect(height).toBeGreaterThanOrEqual(44)
    await menu.getByRole('menuitem', { name: 'Link with a task' }).tap()
    const verbs = page.getByRole('menu').last()
    await expect(verbs).toBeInViewport({ ratio: 1 })
    await expect(menu).toBeInViewport({ ratio: 1 })
  })
})
