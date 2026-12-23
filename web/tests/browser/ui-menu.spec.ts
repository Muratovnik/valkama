/**
 * The menu primitive under the keys and the pointer: the WAI-ARIA APG menu button. The
 * trigger opens it on its first entry; the arrows walk the entries and wrap, Home and End go
 * to the ends; Escape and a choice close it and hand focus back to the trigger; a setting and
 * a choice say their state with a check.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { test } from './test.ts'

async function openSurface(page: Page, asked = '') {
  await page.goto(`/tests/browser/harness.html?lang=en&surface=menu${asked}`)
  const trigger = page.getByRole('button', { name: 'More' })
  await expect(trigger).toBeVisible()
  return trigger
}

/** The entries in order, as a reader of the menu meets them. */
const entries = (page: Page) => page.locator('[role="menu"] [role^="menuitem"]')

/** The harness's five entries and twenty more: longer than a 900px window holds. */
const LONG = 25

/** The open menu's box and how far its entries run, and which entries stand wholly in its box. */
async function readLong(page: Page) {
  const menu = await page.getByRole('menu').evaluate((element) => ({
    ...element.getBoundingClientRect().toJSON(),
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
  }))
  const shown = await entries(page).evaluateAll(
    (items, box) =>
      items.map((item) => {
        const { top, bottom } = item.getBoundingClientRect()
        return top >= box.top && bottom <= box.bottom
      }),
    menu,
  )
  return { menu, shown }
}

/** Whether the entry at `index` stands wholly in the open menu's box. */
async function shownAt(page: Page, index: number) {
  const { shown } = await readLong(page)
  return shown[index]
}

test('the trigger names a menu, and Enter opens it on its first entry', async ({ page }) => {
  const trigger = await openSurface(page)
  await expect(trigger).toHaveAttribute('aria-haspopup', 'menu')
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await page.locator('.menu-before').focus()
  await page.keyboard.press('Tab')
  await expect(trigger).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('menu')).toBeVisible()
  await expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await expect(entries(page)).toHaveCount(5)
  await expect(entries(page).first()).toBeFocused()
  await expect(entries(page).first()).toHaveAttribute('role', 'menuitem')
  await expect(entries(page).nth(1)).toHaveAttribute('role', 'menuitemcheckbox')
  await expect(entries(page).nth(2)).toHaveAttribute('role', 'menuitemradio')
})

test('the arrows walk the entries and wrap, Home and End go to the ends', async ({ page }) => {
  const trigger = await openSurface(page)
  await trigger.focus()
  await page.keyboard.press('ArrowDown')
  const all = entries(page)
  await expect(all.first()).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(all.nth(1)).toBeFocused()
  await page.keyboard.press('End')
  await expect(all.last()).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(all.first()).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await expect(all.last()).toBeFocused()
  await page.keyboard.press('Home')
  await expect(all.first()).toBeFocused()
  // A typed letter goes to the entry it starts.
  await page.keyboard.press('s')
  await expect(page.getByRole('menuitemradio', { name: 'State' })).toBeFocused()
})

test('Escape closes the menu and gives focus back to the trigger', async ({ page }) => {
  const trigger = await openSurface(page)
  await trigger.focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await expect(trigger).toHaveAttribute('aria-expanded', 'false')
})

// The menu is drawn at the page's end, where Tab ran off it and round to the page's head.
for (const { key, reached } of [
  { key: 'Tab', reached: 'After' },
  { key: 'Shift+Tab', reached: 'Before' },
])
  test(`${key} closes the menu and goes on from its trigger`, async ({ page }) => {
    const trigger = await openSurface(page)
    await trigger.focus()
    await page.keyboard.press('Enter')
    await expect(entries(page).first()).toBeFocused()
    await page.keyboard.press(key)
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(page.getByRole('button', { name: reached })).toBeFocused()
  })

test('closing a menu cannot take focus from its first entry after a quick reopen', async ({
  page,
}) => {
  await page.clock.install()
  const trigger = await openSurface(page)
  await trigger.click()
  await expect(page.getByRole('menu')).toBeVisible()

  // The next key must reach the trigger even before any timer gets a turn.
  await page.clock.pauseAt(Date.now() + 2000)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await page.clock.resume()
  await page.keyboard.press('Enter')
  await expect(entries(page).first()).toBeFocused()
})

test('a press outside the menu keeps focus on the button it reached', async ({ page }) => {
  const trigger = await openSurface(page)
  const before = page.getByRole('button', { name: 'Before' })
  await trigger.focus()
  await page.keyboard.press('Enter')
  await expect(entries(page).first()).toBeFocused()
  await before.click()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(before).toBeFocused()
})

test('a choice is made, closes the menu, gives focus back and is checked next time', async ({
  page,
}) => {
  const trigger = await openSurface(page)
  await trigger.focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('menuitemcheckbox', { name: 'Pin to Work' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('.menu-said')).toHaveText('pin true')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(trigger).toBeFocused()

  await trigger.click()
  await expect(page.getByRole('menuitemcheckbox', { name: 'Pin to Work' })).toHaveAttribute(
    'aria-checked',
    'true',
  )
  await expect(page.getByRole('menuitemradio', { name: 'Nothing' })).toHaveAttribute(
    'aria-checked',
    'true',
  )
  await page.getByRole('menuitemradio', { name: 'Goal' }).click()
  await expect(page.locator('.menu-said')).toHaveText('group goal')
  await expect(trigger).toBeFocused()
})

test('the menu is a surface over the page: its fill, its edge, its shadow and room inside', async ({
  page,
}) => {
  const trigger = await openSurface(page)
  await trigger.click()
  const menu = page.getByRole('menu')
  await expect(menu).toBeVisible()
  const look = await menu.evaluate((element) => {
    const style = getComputedStyle(element)
    return {
      fill: style.backgroundColor,
      edge: style.borderTopWidth,
      shadow: style.boxShadow,
      padding: style.paddingTop,
    }
  })
  // Reka draws the menu through a portal, where a style scoped to the component never lands.
  expect(look.fill, 'the menu has a fill of its own').not.toBe('rgba(0, 0, 0, 0)')
  expect(look.edge).toBe('1px')
  expect(look.shadow).not.toBe('none')
  expect(Number.parseFloat(look.padding)).toBeGreaterThan(0)
})

test('every entry is a row of the control height, and the menu stays in the window', async ({
  page,
}) => {
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 700 })
    const trigger = await openSurface(page)
    await trigger.click()
    const menu = page.getByRole('menu')
    const bounds = await menu.evaluate((element) => element.getBoundingClientRect().toJSON())
    expect(bounds.left).toBeGreaterThanOrEqual(0)
    expect(bounds.right).toBeLessThanOrEqual(width)
    const rows = await entries(page).evaluateAll((items) =>
      items.map((item) => item.getBoundingClientRect().height),
    )
    for (const height of rows) expect(height).toBe(36)
    await page.keyboard.press('Escape')
  }
})

test('a menu longer than the window stays in it and scrolls, and the arrows bring the entry they reach into view', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const trigger = await openSurface(page, `&entries=${LONG - 5}`)
  await trigger.focus()
  await page.keyboard.press('Enter')
  await expect(entries(page)).toHaveCount(LONG)
  await expect(entries(page).first()).toBeFocused()
  const opened = await readLong(page)
  expect(opened.menu.top).toBeGreaterThanOrEqual(0)
  expect(opened.menu.bottom).toBeLessThanOrEqual(900)
  expect(
    opened.menu.scrollHeight,
    'the entries run past the menu, which scrolls them',
  ).toBeGreaterThan(opened.menu.clientHeight)
  // The first entry out of the menu's box, reached by the arrows, comes into it.
  const hidden = opened.shown.indexOf(false)
  expect(hidden).toBeGreaterThan(0)
  for (let step = 0; step < hidden; step += 1) await page.keyboard.press('ArrowDown')
  await expect(entries(page).nth(hidden)).toBeFocused()
  expect(await shownAt(page, hidden)).toBe(true)
  // Up from the first wraps to the last, which comes into the box too, and down wraps back.
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowUp')
  await expect(entries(page).last()).toBeFocused()
  expect(await shownAt(page, LONG - 1)).toBe(true)
  await page.keyboard.press('ArrowDown')
  await expect(entries(page).first()).toBeFocused()
  expect(await shownAt(page, 0)).toBe(true)
})

test('near the window’s foot a long menu opens above its trigger, inside the window', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 900 })
  const trigger = await openSurface(page, `&entries=${LONG - 5}&place=low`)
  await trigger.click()
  await expect(entries(page)).toHaveCount(LONG)
  const { menu } = await readLong(page)
  const under = await trigger.evaluate((element) => element.getBoundingClientRect().top)
  expect(menu.bottom, 'the menu stands above its trigger').toBeLessThanOrEqual(under)
  expect(menu.top).toBeGreaterThanOrEqual(0)
  expect(menu.scrollHeight).toBeGreaterThan(menu.clientHeight)
})
