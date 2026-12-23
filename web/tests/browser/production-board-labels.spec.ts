/**
 * Labels on a board tile in the built application: one line of whole words and a
 * count of the rest, a word that stays legible on a pointed-at sheet and a face
 * that comes up when it is pointed at, and a label that filters while the rest of
 * the sheet opens the card.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { centre, openBoard, openList, serve } from './boardPage.ts'
import { drawnColours } from './contrast.ts'
import { expectEvenLabels } from './labelInsets.ts'
import { brief, identity, serveSpace, stateOf } from './longSpace.ts'
import { spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'

/** The fill drawn behind a chip's word, or nothing where it has none of its own. */
const faceOf = (chip: Locator) =>
  chip.locator('.chip-face').evaluate((node) => getComputedStyle(node).backgroundColor)

test('a label chip on a tile filters instead of opening, and the rest of the sheet opens it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
  const sheet = page.locator('.work-item-column[data-state="dev"] .work-item-tile').first()
  const chip = sheet.locator('.label-chip').first()
  await expect(chip).toBeVisible()
  await sheet.locator('.tile-title').hover()
  const face = await faceOf(chip)
  expect(face).not.toBe('rgba(0, 0, 0, 0)')
  const word = await chip.locator('.chip-face').evaluate(drawnColours, 'own' as const)
  expect(word.contrast).toBeGreaterThanOrEqual(4.5)
  // Pointing at the label alone highlights its action.
  await chip.hover()
  await expect.poll(() => faceOf(chip)).not.toBe(face)
  // A chip lies over the open target stretched across the sheet, so the pointer reaches it.
  await chip.click()
  await expect(page.locator('.drawer')).toHaveCount(0)
  await sheet.locator('.tile-open').focus()
  await expect(chip).toHaveJSProperty('tabIndex', 0)
  // Anywhere else on the sheet — here its last line, the holder — lies under the open
  // target and opens the card.
  const facts = await centre(sheet.locator('.tile-facts'))
  await page.mouse.click(facts.x, facts.y)
  await expect(page.locator('.drawer')).toBeVisible()
})

for (const width of [1440, 1024, 390] as const)
  test(`a tile keeps its labels on one line and counts the rest at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await installBackend(page)
    await serve(page)
    await openBoard(page)
    const sheet = page.locator('[data-reference="MAIN-430"] .work-item-tile')
    const line = sheet.locator('.tile-labels')
    const chips = line.locator('> .label-chip')
    const count = line.locator('> [data-facet="labels"]')
    await expect(count).toBeVisible()
    // Labels used to wrap, one 28px row per chip in a narrow column.
    const drawn = await chips.evaluateAll((elements) =>
      elements.map((element) => {
        const box = element.getBoundingClientRect()
        return { top: Math.round(box.top), right: box.right, height: box.height }
      }),
    )
    const edge = await line.evaluate((element) => element.getBoundingClientRect().right)
    expect(new Set(drawn.map((chip) => chip.top)).size).toBe(1)
    expect(drawn.length).toBeGreaterThanOrEqual(1)
    expect(drawn.length).toBeLessThanOrEqual(3)
    for (const chip of drawn) expect(chip.right).toBeLessThanOrEqual(edge + 0.5)
    // The line is a line of text tall, and the pointer still has its 28px: the box
    // reaches past the line into the air around it.
    const box = await line.boundingBox()
    expect(box?.height).toBeLessThan(24)
    const target = await chips
      .first()
      .evaluate((chip) => Number.parseFloat(getComputedStyle(chip, '::after').height))
    expect(Math.round(target)).toBe(28)
    // Whole chips and the count of the rest add up to the item's four labels.
    const rest = 4 - drawn.length
    await expect(count).toHaveText(`${rest} more label${rest === 1 ? '' : 's'}`)
    // The sheet is still one Tab stop, the copy measured out of sight included.
    const stops = await sheet.evaluate(
      (element) =>
        [...element.querySelectorAll<HTMLElement>('button, a, [tabindex]')].filter(
          (candidate) => candidate.tabIndex >= 0,
        ).length,
    )
    expect(stops).toBe(1)
    await count.click()
    await expect(chips).toHaveText(['agent-packets', 'coordinator', 'decision-review', 'ui'])
    await expect(page.locator('.drawer')).toHaveCount(0)
    await count.press('Escape')
    await expect(count).toBeFocused()
    await expect(count).toHaveAttribute('aria-expanded', 'false')
  })

const longLabel = 'localization-review-for-an-unbroken-application-identifier'
const labels = ['instructions', 'ui', 'ui-delivery', longLabel]

const views = [
  {
    view: 'board',
    open: (page: Page) => openBoard(page, {}),
    item: (page: Page, id: number) => page.locator(`[data-board-tile="MAIN-${id}"]`),
  },
  {
    view: 'list',
    open: (page: Page) => openList(page, { sort: 'number' }),
    item: (page: Page, id: number) => page.getByRole('row').filter({ hasText: `MAIN-${id}` }),
  },
]

for (const { view, open } of views)
  // A list as narrow as a phone prints no labels.
  for (const width of view === 'board' ? [1440, 390] : [1440])
    test(`a label of the ${view} gives its words the same room on every side at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 })
      await installBackend(page)
      await serveSpace(page, [
        brief(301, stateOf(1), { labels: ['Handoff', 'ui'] }),
        brief(302, stateOf(1), { labels: ['метка'] }),
      ])
      await open(page)
      const faces = page.locator('[data-reference] .chip-face, tbody .chip-face')
      await expect(faces.first()).toBeVisible()
      await expectEvenLabels(faces, 3)
    })

for (const { view, open, item } of views)
  test(`the ${view} opens all labels and filters by a hidden label from the keyboard`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1458, height: 900 })
    await installBackend(page)
    await serveSpace(page, [
      brief(301, stateOf(1), { labels }),
      brief(302, stateOf(1), { labels: ['ui'] }),
    ])
    await open(page)
    const sheet = item(page, 301)
    const peer = item(page, 302)
    await expect(peer).toBeVisible()
    const more = sheet.getByRole('button', { name: /more labels?|Show fewer/ })
    await expect(more).toBeVisible()
    await sheet.locator('.tile-open, .list-open').focus()
    await page.keyboard.press('Tab')
    await expect(sheet.getByRole('button', { name: 'Filter: label instructions' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(sheet.getByRole('button', { name: 'Filter: label ui', exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(more).toBeFocused()
    await page.keyboard.press('Enter')
    const last = sheet.getByRole('button', { name: `Filter: label ${longLabel}` })
    await expect(last).toBeVisible()
    await expect(sheet.locator('.label-chip')).toHaveText(labels)
    await last.press('Escape')
    await expect(more).toBeFocused()
    await expect(last).toHaveCount(0)
    await page.keyboard.press('Space')
    await expect(sheet.getByRole('button', { name: 'Filter: label ui-delivery' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(last).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(peer).toHaveCount(0)
    await expect(sheet).toBeVisible()
    await expect(page.locator('.drawer')).toHaveCount(0)
  })

test.describe('touch', () => {
  test.use({ hasTouch: true })

  test('a lone long label can be read and used without opening its card', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await installBackend(page)
    await serveSpace(page, [
      brief(312, stateOf(1), { labels: [longLabel] }),
      brief(313, stateOf(1)),
    ])
    await openBoard(page, {})
    const sheet = page.locator('[data-board-tile="MAIN-312"]')
    const peer = page.locator('[data-board-tile="MAIN-313"]')
    await expect(peer).toBeVisible()
    await sheet.getByRole('button', { name: '1 more label' }).tap()
    const label = sheet.getByRole('button', { name: `Filter: label ${longLabel}` })
    await expect(label).toHaveText(longLabel)
    expect(await label.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
    await label.tap()
    await expect(peer).toHaveCount(0)
    await expect(sheet).toBeVisible()
    await expect(page.locator('.drawer')).toHaveCount(0)
  })
})

test('a tile names its type, low priority and progress apart from the labels', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await installBackend(page)
  const checklist = [true, false, false].map((done, index) => ({
    id: identity(1210 + index),
    text: 'Review',
    done,
    claimed_by: '',
    done_by: '',
    by_previous_holder: false,
  }))
  await serveSpace(page, [
    brief(340, stateOf(1), {
      kind: 'improvement',
      priority: 'low',
      checklist,
      labels: labels.slice(0, 3),
    }),
    brief(341, stateOf(1), { kind: 'bug' }),
  ])
  await openBoard(page, {})
  const sheet = page.locator('[data-board-tile="MAIN-340"]')
  const title = sheet.locator('.tile-open')
  await expect(title).toHaveAccessibleDescription(/Improvement.*Low.*Conditions met: 1\/3/)
  await expect(sheet.getByRole('img', { name: 'Conditions met: 1/3' })).toHaveText('1/3')
  await expect(sheet.locator('.label-chip')).toHaveText(['instructions', 'ui', 'ui-delivery'])
  await expect(sheet.locator('[data-facet="kind"]')).toHaveText('Improvement')
  const peer = page.locator('[data-board-tile="MAIN-341"]')
  await expect(peer.locator('[data-facet="kind"]')).toHaveText('Bug')
  await expect(peer.locator('.label-chip')).toHaveCount(0)
})
