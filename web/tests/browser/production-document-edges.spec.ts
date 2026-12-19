import AxeBuilder from '@axe-core/playwright'
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { aCardAsking, HUB_TITLE, LINK, linkIn, LONG_PATH } from './documentBackend.ts'
import {
  expectWidth,
  inWindow,
  openBesideCard,
  paneOf,
  readingTabs,
  settled,
  shot,
  WINDOW,
} from './documentBeside.ts'
import { blockedWorkItem, spaceRef } from './planningFixtures.ts'
import { test } from './test.ts'
import { visibleCard } from './workspacePage.ts'

/**
 * The edges of a document beside a card or the questions: its divider, its frames, the
 * longest path, the threshold itself, and the same pair in Russian and in a forced palette.
 */

for (const [input, activate] of [
  ['keyboard', (control: Locator) => control.press('Enter')],
  ['pointer', (control: Locator) => control.click()],
] as const) {
  test(`joining and splitting by ${input} restores the reading place and pane width`, async ({
    page,
  }) => {
    const { drawer } = await openBesideCard(page)
    await linkIn(drawer, LINK).click()
    const { pane, body, edge, target } = paneOf(page)
    await expect(target).toBeFocused()
    await edge.press('ArrowRight')
    await expect(edge).toHaveAttribute('aria-valuenow', '630')
    const top = await body.evaluate((node) => node.scrollTop)
    const join = page.getByRole('button', { name: 'Show one pane' })
    const split = page.getByRole('button', { name: 'Arrange the selected tab', exact: true })
    const plan = page.getByRole('menuitem', { name: 'Show docs/plan.md on the right' })
    const tabs = readingTabs(page)

    await activate(join)
    await expect(pane).toBeHidden()
    await expect(page.locator('[data-workspace-link]')).toBeAttached()
    await expect(edge).toHaveCount(0)
    await expect(tabs.card).toHaveAttribute('aria-selected', 'true')
    await expect(tabs.plan).toBeVisible()
    await expectWidth(page, drawer, WINDOW.width - 260)
    await shot(page, `beside-card-joined-${input}`)
    // Split now occupies the exact point just pressed to join. Move the
    // pointer before the new action, as the menu's stray-press guard requires.
    await page.mouse.move(0, 0)
    await activate(split)
    await expect(split).toHaveAttribute('aria-expanded', 'true')
    await activate(plan)
    await expect(pane).toBeVisible()
    await expect(edge).toHaveAttribute('aria-valuenow', '630')
    await expect.poll(() => body.evaluate((node) => node.scrollTop)).toBe(top)

    await page.getByRole('button', { name: 'Close docs/plan.md' }).click()
    await expect(page.locator('[data-workspace-link]')).toHaveCount(0)
    await expect(drawer).toBeVisible()
  })
}

test('a long path gives up its start, at the narrowest the pane stands', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 900 })
  const { drawer } = await aCardAsking(page, `Read \`${LONG_PATH}\` first.`)
  await linkIn(drawer, LONG_PATH).click()
  const { pane, title, edge } = paneOf(page)
  await expect(title).toHaveText('The long way down')
  await edge.press('Home')
  await expect(edge).toHaveAttribute('aria-valuenow', '360')
  await expectWidth(page, pane, 360)
  const path = pane.getByRole('button', { name: `Copy the path ${LONG_PATH}` })
  await expect(path).toBeVisible()
  await expect(path).toHaveAttribute('data-tooltip', 'Copy the path')
  await inWindow(page, path)
  expect(await path.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true)
  // The path is cut, so its hint says it whole over what a press does.
  await path.hover()
  await expect(page.locator('.tooltip-hint .tooltip-words')).toHaveText(LONG_PATH)
  await page.mouse.move(0, 0)
  // Two rows however long the path: the actions stand below it.
  await expect(pane.getByRole('button', { name: 'Close the document' })).toHaveCount(0)
  const pathBox = await path.boundingBox()
  const refresh = await pane.getByRole('button', { name: 'Refresh' }).boundingBox()
  expect(refresh?.y).toBeGreaterThanOrEqual((pathBox?.y ?? 0) + (pathBox?.height ?? 0))
  await shot(page, 'beside-card-threshold-long-path')
})

test('one divider respects both minimum widths and keeps its ratio as the window changes', async ({
  page,
}) => {
  const { drawer } = await openBesideCard(page)
  await linkIn(drawer, LINK).click()
  const { edge, pane, target } = paneOf(page)
  await expect(target).toBeFocused()
  await expect(edge).toHaveAttribute('aria-valuemin', '360')
  await expect(edge).toHaveAttribute('aria-valuemax', '868')
  await expect(edge).toHaveAttribute('aria-valuenow', '614')
  await edge.press('Home')
  await expect(edge).toHaveAttribute('aria-valuenow', '360')
  await expectWidth(page, pane, 360)
  await expectWidth(page, drawer, 868)
  await edge.press('End')
  await expect(edge).toHaveAttribute('aria-valuenow', '868')
  await expectWidth(page, pane, 868)
  await expectWidth(page, drawer, 360)

  await page.setViewportSize({ width: 1800, height: 900 })
  const left = Math.round((1528 * 868) / 1228)
  await expect(edge).toHaveAttribute('aria-valuenow', String(left))
  await expectWidth(page, pane, left)
  await expectWidth(page, drawer, 1528 - left)
})

test('following a document link retains the original draft and asks only on closing its card', async ({
  page,
}) => {
  const { drawer, comment } = await openBesideCard(page)
  await linkIn(drawer, LINK).click()
  const { pane, title } = paneOf(page)
  await expect(title).toHaveText('The migration plan')
  // Plain references in a document resolve through the global search.
  const { reference, title: itemTitle, work_item_id, planning_space_id } = blockedWorkItem
  await page.route('**/api/modules/planning/search?*', (route) =>
    route.fulfill({
      json: {
        interface_version: 'valkama-planning-search',
        query: reference,
        limit: 50,
        has_more: false,
        items: [
          {
            target: { space_ref: spaceRef, reference, writable: true },
            item: {
              work_item_id,
              planning_space_id,
              reference,
              title: itemTitle,
              state: { name: 'Dev' },
              open: true,
              container_state: null,
              claim_ref: '',
            },
          },
        ],
        coverage: [{ space_ref: spaceRef, status: 'searched', reason: null }],
      },
    }),
  )
  await comment.fill('A draft the card asks about')
  await pane.getByRole('link', { name: 'MAIN-265', exact: true }).click()
  const current = visibleCard(page)
  await expect(current).toHaveCount(2)
  await expect(current.locator('.head-reference')).toHaveText(['MAIN-264', 'MAIN-265'])
  await expect(pane).toBeHidden()
  const original = current.filter({ has: page.locator('.head-reference', { hasText: 'MAIN-264' }) })
  await expect(original.getByRole('textbox', { name: 'Comment', exact: true })).toHaveValue(
    'A draft the card asks about',
  )
  await page.getByRole('button', { name: /^Close MAIN-265/u }).click()
  await expect(page.locator('.confirm-strip')).toHaveCount(0)
  await expect(pane).toBeVisible()

  await readingTabs(page).card.click()
  await expect(current.locator('.head-reference')).toHaveText('MAIN-264')
  const retained = current.locator('.discussion-form').getByRole('textbox')
  await expect(retained).toHaveValue('A draft the card asks about')
  await page.getByRole('button', { name: /^Close MAIN-264/u }).click()
  await expect(current.getByRole('button', { name: 'Discard', exact: true })).toBeVisible()
  await expect(pane).toBeVisible()
  await expect(retained).toHaveValue('A draft the card asks about')
})

test('the two panes hold to the accessibility rules, with their frames', async ({ page }) => {
  const { drawer } = await openBesideCard(page)
  await linkIn(drawer, LINK).click()
  const { target } = paneOf(page)
  await expect(target).toBeVisible()
  const { violations } = await new AxeBuilder({ page }).include('.app-workspace').analyze()
  expect(violations.map(({ id, nodes }) => [id, nodes[0]?.target])).toEqual([])
})

test('a frame is a stop only while there is something in it to scroll', async ({ page }) => {
  const { drawer } = await openBesideCard(page)
  await linkIn(drawer, LINK).click()
  const { edge, pane, target } = paneOf(page)
  await expect(target).toBeFocused()
  const code = pane.locator('.rich-pre')
  const overflows = () => code.evaluate((node) => node.scrollWidth > node.clientWidth)
  await edge.press('Home')
  await expect(code).toHaveAttribute('tabindex', '0')
  await expect.poll(overflows).toBe(true)
  await edge.press('End')
  await expect.poll(overflows).toBe(false)
  await expect(code).not.toHaveAttribute('tabindex')
  await edge.press('Home')
  await expect.poll(overflows).toBe(true)
  await expect(code).toHaveAttribute('tabindex', '0')
})

test.describe('in Russian', () => {
  test.use({ locale: 'ru-RU' })

  test('the pair takes the longer words', async ({ page }) => {
    await page.setViewportSize(WINDOW)
    const { drawer } = await aCardAsking(page, `Read \`${LINK}\` first.`)
    await drawer.getByRole('link', { name: `Открыть документ в Valkama: ${LINK}` }).click()
    const pane = page.getByRole('region', { name: /^Документ: / })
    await expect(pane.locator('.document-block.is-target')).toBeFocused()
    await expect(
      pane.getByRole('link', { name: 'Перейти к #part-two в этом документе' }),
    ).toBeAttached()
    await shot(page, 'beside-card-1500-ru')
  })
})

test.describe('in a forced palette', () => {
  test.use({ forcedColors: 'active' })

  test('the line between the panes stays', async ({ page }) => {
    const { drawer } = await openBesideCard(page)
    await linkIn(drawer, LINK).click()
    const { edge, target } = paneOf(page)
    await expect(target).toBeVisible()
    const line = edge.locator('.overlay-resizer-grip')
    await expect(line).toBeVisible()
    await expect(line).toHaveCSS('width', '2px')
    await expect(line).toHaveCSS('forced-color-adjust', 'none')
    await expect(line).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await shot(page, 'beside-card-forced')
  })
})

/** The questions waiting for an answer, opened from the card, with the link pressed in them. */
async function besideTheQuestions(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 })
  const { drawer } = await aCardAsking(page, `Read \`${LINK}\` first.`)
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
  await page.getByRole('button', { name: /^(Needs my answer|Ждут моего ответа)/u }).click()
  const hub = page.getByRole('dialog')
  await settled(hub)
  // The one in the prompt: the task's number above the question is a link as well.
  await hub.locator('.request-prompt .rich-reference').first().click()
  await expect(page.locator('.document-block.is-target')).toBeFocused()
  return hub
}

test.describe('the questions, either side of their threshold', () => {
  test('from 1160 the document stands beside them', async ({ page }) => {
    const hub = await besideTheQuestions(page, 1160)
    await expect(page.getByRole('region', { name: HUB_TITLE })).toBeVisible()
    await settled(hub)
    await inWindow(page, paneOf(page).pane)
    await shot(page, 'beside-questions-threshold')
  })

  test('at 1159 it stands over them', async ({ page }) => {
    await besideTheQuestions(page, 1159)
    await expect(paneOf(page).pane).toHaveCount(0)
    await expect(page.locator('.document-drawer')).toBeVisible()
    await shot(page, 'over-questions-1159')
  })
})

test.describe('the questions in Russian', () => {
  test.use({ locale: 'ru-RU' })

  test('beside them, with the longer words', async ({ page }) => {
    const hub = await besideTheQuestions(page, WINDOW.width)
    await expect(page.getByRole('region', { name: 'Ждут моего ответа' })).toBeVisible()
    await settled(hub)
    await shot(page, 'beside-questions-1500-ru')
  })
})

test.describe('the questions in a forced palette', () => {
  test.use({ forcedColors: 'active' })

  test('beside them, each pane in its own frame', async ({ page }) => {
    const hub = await besideTheQuestions(page, WINDOW.width)
    await expect(paneOf(page).pane).toHaveCSS('border-inline-start-style', 'solid')
    await settled(hub)
    await shot(page, 'beside-questions-forced')
  })
})
