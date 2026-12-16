import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { parsePlatformRoute, serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { shot } from './boardPage.ts'
import { largeChainHere, serve, showChain } from './chainFixtures.ts'
import { enableExecutionTab } from './executionFixtures.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { blockedWorkItem, spaceRef, spaceScope, workItem, workItemRef } from './planningFixtures.ts'
import { sixtyEvents } from './served/cardParts.ts'
import { pressWhereItStands } from './stuckPress.ts'
import { test } from './test.ts'
import { currentWorkspaceTab, visibleCard } from './workspacePage.ts'

for (const { width, afterEscape } of [
  {
    width: 1440,
    afterEscape: async (empty: Locator) => {
      await expect(empty).toBeVisible()
      await empty.getByRole('button', { name: 'Close empty group' }).press('Enter')
      await expect(empty).toHaveCount(0)
    },
  },
  { width: 390, afterEscape: (empty: Locator) => expect(empty).toHaveCount(0) },
]) {
  test(`Escape restores board focus and only a visible split needs closing at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await installBackend(page)
    await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
    const workspace = page.locator('.workspace')
    const opener = page.locator('.work-item-column[data-state="dev"] .tile-open').first()
    await expect(opener).toBeVisible()
    const before = await workspace.boundingBox()
    await opener.click()
    const drawer = page.locator('.drawer')
    await expect(drawer).toBeVisible()
    await expect(drawer).toHaveCSS('transform', 'none')
    await expect(drawer.locator('.head-reference')).toHaveText(workItemRef.reference)
    await expect(workspace).toBeAttached()
    await expect(workspace).toBeVisible({ visible: width === 1440 })
    const bounds = await drawer.boundingBox()
    expect(bounds).not.toBeNull()
    expect(bounds?.x).toBeGreaterThanOrEqual(0)
    expect((bounds?.x ?? Infinity) + (bounds?.width ?? Infinity)).toBeLessThanOrEqual(width)
    await page.keyboard.press('Escape')
    await expect(drawer).toHaveCount(0)
    await expect(opener).toBeFocused()
    await expect.poll(() => parsePlatformRoute(page.url()).entity).toBeUndefined()
    await afterEscape(page.locator('[data-empty-group]'))
    await expect.poll(() => workspace.boundingBox()).toEqual(before)
  })
}

test('Russian relations keep one hierarchy, aligned controls, and narrow content readable', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('valkama-locale', 'ru'))
  await page.setViewportSize({ width: 1440, height: 1000 })
  await installBackend(page)
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
  await page.locator('.work-item-column[data-state="dev"] .work-item-tile').first().click()
  const drawer = page.locator('.drawer')
  // The holder is named once, among the facts in the head, and the body holds
  // no fact grid that says it again (a step's own holder is the step's).
  await expect(drawer.locator('.card-holder')).toContainText(/Ответственный\s*codex/u)
  await expect(drawer.locator('.drawer-frame-content')).not.toContainText(/Ответственный\s*codex/u)
  const result = drawer.getByRole('textbox', { name: 'Комментарий', exact: true })
  const emptyHeight = await heightOf(result)
  const longDraft =
    'Проверены связи между задачами, история решений и подробное описание результата. '.repeat(16)
  await result.fill(longDraft)
  await expect(result).toHaveValue(longDraft)
  await expect(result).toHaveCSS('font-size', '15px')
  const draftHeight = await heightOf(result)
  expect(draftHeight).toBeGreaterThan(emptyHeight)
  expect(draftHeight).toBeGreaterThanOrEqual(140)
  await drawer.getByRole('tab', { name: 'Связи', exact: true }).click()
  await expect(drawer.getByRole('heading', { name: /^Связанная работа/ })).toHaveCount(1)
  await expect(drawer.getByRole('heading', { name: 'Свидетельства', exact: true })).toHaveCount(1)
  await expect(drawer.getByRole('heading', { name: 'Внешние ресурсы', exact: true })).toHaveCount(0)
  await page.setViewportSize({ width: 760, height: 900 })
  const add = drawer.getByRole('button', { name: 'Добавить связь', exact: true })
  await add.click()
  const picker = page.getByRole('dialog', { name: 'Связанная задача', exact: true })
  await expect(picker).toBeVisible()
  const kind = picker.getByRole('combobox', { name: 'Тип связи', exact: true })
  const direction = picker.getByRole('combobox', { name: 'Направление', exact: true })
  await expect(kind).toBeVisible()
  await expect(direction).toHaveCount(0)
  await kind.click()
  await page.getByRole('option', { name: 'Блокирует', exact: true }).click()
  await expect(direction).toBeVisible()
  await page.setViewportSize({ width: 390, height: 900 })
  await expectNoSilentClipping(page, 'Russian inspector relations at 390px')
  await expect(
    picker.getByRole('textbox', { name: 'Ссылка, номер или название', exact: true }),
  ).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(picker).toHaveCount(0)
  await expect(drawer).toBeVisible()
  await expect(add).toBeFocused()
})

test('an unsent comment survives browser Back, global search and a reload until it is let go', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  await page.route('**/api/modules/planning/search?*', (route) =>
    route.fulfill({
      json: {
        interface_version: 'valkama-planning-search',
        query: blockedWorkItem.reference,
        limit: 50,
        has_more: false,
        items: [
          {
            target: {
              space_ref: spaceRef,
              reference: blockedWorkItem.reference,
              writable: true,
            },
            item: {
              work_item_id: blockedWorkItem.work_item_id,
              planning_space_id: workItem.planning_space_id,
              reference: blockedWorkItem.reference,
              title: blockedWorkItem.title,
              state: { name: 'Todo' },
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
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
  await page.locator('.work-item-column[data-state="dev"] .work-item-tile').first().click()
  const drawer = visibleCard(page)
  await expect(drawer.locator('.head-reference')).toHaveText(workItemRef.reference)
  const itemUrl = page.url()
  const strip = drawer.locator('.confirm-strip')
  const comment = drawer.getByRole('textbox', { name: 'Comment', exact: true })
  /** What a reload or a closing tab sends: whether the page holds it. */
  const reloadHeld = () =>
    page.evaluate(() => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    })
  const findAndOpen = async () => {
    await page.keyboard.press('Control+k')
    const finder = page.getByRole('dialog', { name: 'Tasks and actions', exact: true })
    await finder.getByRole('combobox').fill(blockedWorkItem.reference)
    await expect(finder.getByRole('option')).toContainText(blockedWorkItem.title)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await expect(finder).toBeHidden()
  }

  expect(await reloadHeld()).toBe(false)
  await comment.fill('Half a thought')
  expect(await reloadHeld()).toBe(true)

  // Back leaves the editor mounted. Forward returns to the same draft.
  await page.goBack()
  await expect.poll(() => parsePlatformRoute(page.url()).entity).toBeUndefined()
  await expect(page.locator('[data-workspace-card]')).toBeAttached()
  await expect(page.locator('[data-workspace-card]')).toBeVisible()
  await expect(currentWorkspaceTab(page)).toHaveAccessibleName('Work MAIN')
  await expect(comment).toHaveValue('Half a thought')
  expect(await reloadHeld()).toBe(true)
  await page.goForward()
  await expect(page).toHaveURL(itemUrl)
  await expect(strip).toHaveCount(0)
  await expect(comment).toHaveValue('Half a thought')

  // Global search opens another task without discarding the original comment.
  await findAndOpen()
  await expect(page).toHaveURL(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      entity: planningWorkItemEntity({ space_ref: spaceRef, reference: blockedWorkItem.reference }),
    }),
  )
  await expect(drawer.locator('.head-reference')).toHaveText(blockedWorkItem.reference)
  await expect(page.locator('.confirm-strip')).toHaveCount(0)
  expect(await reloadHeld()).toBe(true)
  await page.goBack()
  await expect(page).toHaveURL(itemUrl)
  await expect(drawer.locator('.head-reference')).toHaveText(workItemRef.reference)
  await expect(strip).toHaveCount(0)
  await expect(comment).toHaveValue('Half a thought')

  // Only closing the editor asks. Keeping it still protects against a reload.
  await page.keyboard.press('Escape')
  await expect(strip).toContainText('Unsaved changes will be lost: comment')
  await strip.getByRole('button', { name: 'Keep editing', exact: true }).click()
  await expect(strip).toHaveCount(0)
  await expect(page).toHaveURL(itemUrl)
  await expect(comment).toHaveValue('Half a thought')
  expect(await reloadHeld()).toBe(true)
  await page.keyboard.press('Escape')
  await strip.getByRole('button', { name: 'Discard', exact: true }).click()
  // Closing a tab returns to the search result in that group. The board stays alongside.
  await expect(currentWorkspaceTab(page)).toHaveAccessibleName(blockedWorkItem.reference)
  await expect(drawer.locator('.head-reference')).toHaveText(blockedWorkItem.reference)
  const tabs = page.locator('[data-workspace-tabs]')
  await expect(tabs.getByRole('tab', { name: workItemRef.reference })).toHaveCount(0)
  await expect(tabs.getByRole('tab', { name: 'Work MAIN', selected: true })).toBeVisible()
  await expect(page.locator('.work-item-board')).toBeVisible()
  expect(await reloadHeld()).toBe(false)

  // Back can reopen a closed tab, but it cannot recover a discarded draft.
  await page.goBack()
  await expect(drawer.locator('.head-reference')).toHaveText(workItemRef.reference)
  await expect(strip).toHaveCount(0)
  await expect(comment).toHaveValue('')
})

async function topOf(locator: Locator): Promise<number> {
  const box = await locator.boundingBox()
  return box?.y ?? 0
}

async function heightOf(locator: Locator): Promise<number> {
  const box = await locator.boundingBox()
  return box?.height ?? 0
}

/**
 * The drawer has stopped sliding in, so that a place read on it stays its place: a section
 * pressed while it still moves is pressed somewhere else.
 */
const settledIn = (drawer: Locator) => expect(drawer).toHaveCSS('transform', 'none')

for (const width of [1440, 390]) {
  test(`the card's head goes with the text, 1:1, and the sections stay in reach at ${width}px`, async ({
    page,
  }) => {
    await page.addInitScript(() => localStorage.setItem('valkama-locale', 'ru'))
    await enableExecutionTab(page)
    await page.setViewportSize({ width, height: 700 })
    await installBackend(page, { longRead: true })
    await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
    await page.locator('.work-item-column[data-state="dev"] .work-item-tile').first().click()
    const drawer = page.locator('.drawer')
    await expect(drawer.locator('.head-reference')).toHaveText(workItemRef.reference)
    await expect(drawer).toHaveCSS('transform', 'none')

    // Every section is on the one row, or a scroll of that row away.
    const tabs = drawer.locator('.inspector-tabs')
    const sections = tabs.getByRole('tab')
    await expect(sections).toHaveCount(5)
    const tops = await sections.evaluateAll((nodes) =>
      nodes.map((node) => Math.round(node.getBoundingClientRect().top)),
    )
    expect(new Set(tops).size).toBe(1)
    await tabs.getByRole('tab', { name: 'Системные события', exact: true }).focus()
    await expect(tabs.getByRole('tab', { name: 'Системные события', exact: true })).toBeInViewport({
      ratio: 0.99,
    })

    // Read down: the title, the facts and the text all move by the distance scrolled.
    const body = drawer.locator('.drawer-frame-body')
    await body.hover()
    const moved = [drawer.locator('h2').first(), drawer.locator('.card-facts-block')]
    const probe = drawer.locator('.drawer-frame-content .overview > :first-child')
    const before = await Promise.all([...moved, probe].map((part) => topOf(part)))
    await page.mouse.wheel(0, 30)
    await expect.poll(() => body.evaluate((node) => node.scrollTop)).toBe(30)
    const after = await Promise.all([...moved, probe].map((part) => topOf(part)))
    expect(after.map((top, index) => Math.round(before[index] - top))).toEqual([30, 30, 30])

    // Further down the sections hold the top of the scroller and the text goes under them.
    const edge = await topOf(body)
    await page.mouse.wheel(0, 400)
    await expect.poll(() => topOf(drawer.locator('.drawer-frame-tabs'))).toBeCloseTo(edge, 0)

    // Back at the top the head is where it was.
    await body.evaluate((node) => node.scrollTo({ top: 0 }))
    expect(await topOf(moved[0])).toBeCloseTo(before[0], 0)
  })

  test(`on first opening System events the latest two short rows fit under the tabs at ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 700 })
    await page.addInitScript(() => localStorage.setItem('valkama-locale', 'ru'))
    await installBackend(page, { events: sixtyEvents(), longRead: true })
    await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
    await page.locator('.work-item-column[data-state="dev"] .tile-open').first().click()
    const drawer = page.locator('.drawer')
    await settledIn(drawer)
    const tabs = drawer.locator('.drawer-frame-tabs')
    const tab = tabs.getByRole('tab', { name: 'Системные события', exact: true })
    await tab.click()
    const events = drawer.locator('.activity .entry[data-kind="event"]')
    await expect(events.first()).toBeVisible()
    await page.screenshot(shot(info, `card-events-${width}.png`))
    await expect(tab).toBeInViewport({ ratio: 0.99 })
    expect(await topOf(events.first())).toBeGreaterThanOrEqual(
      (await topOf(tabs)) + (await heightOf(tabs)) - 1,
    )
    await expect(events.nth(1)).toBeInViewport({ ratio: 0.99 })
  })

  test(`a section pressed read far down starts at its own top, the sections where they were, at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 500 })
    // A long Activity as well as a long Overview: nothing to clamp the scroll between them.
    await installBackend(page, { events: sixtyEvents(), longRead: true })
    await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
    await page.locator('.work-item-column[data-state="dev"] .work-item-tile').first().click()
    const drawer = page.locator('.drawer')
    const body = drawer.locator('.drawer-frame-body')
    const tabs = drawer.locator('.drawer-frame-tabs')
    await expect(drawer.locator('.card-facts')).toBeVisible()
    await settledIn(drawer)
    const edge = await topOf(body)
    await body.evaluate((node) => node.scrollTo({ top: node.scrollHeight }))
    await expect.poll(() => topOf(tabs)).toBeCloseTo(edge, 0)

    await pressWhereItStands(page, tabs.getByRole('tab', { name: 'System events', exact: true }))
    await expect(drawer.locator('.overview')).toBeHidden()
    expect(await topOf(tabs)).toBeCloseTo(edge, 0)
    const start = await topOf(drawer.locator('.drawer-frame-content'))
    expect(start).toBeCloseTo(edge + (await heightOf(tabs)), 0)
  })

  test(`a short section read from far down lets the scroller come back, and starts in sight, at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 700 })
    await installBackend(page, { longRead: true })
    await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
    await page.locator('.work-item-column[data-state="dev"] .work-item-tile').first().click()
    const drawer = page.locator('.drawer')
    const body = drawer.locator('.drawer-frame-body')
    const tabs = drawer.locator('.drawer-frame-tabs')
    await expect(drawer.locator('.card-facts')).toBeVisible()
    await settledIn(drawer)
    await body.evaluate((node) => node.scrollTo({ top: node.scrollHeight }))

    await pressWhereItStands(page, tabs.getByRole('tab', { name: /Memory/iu }))
    await expect(drawer.locator('.overview')).toBeHidden()
    const start = await topOf(drawer.locator('.drawer-frame-content'))
    expect(start).toBeCloseTo((await topOf(tabs)) + (await heightOf(tabs)), 0)
    // No blank to scroll into below a short section.
    expect(
      await body.evaluate((node) => node.scrollHeight - node.clientHeight - node.scrollTop),
    ).toBeLessThanOrEqual(1)
  })
}

// A card's chain members walked from the keyboard: a long group opened and
// closed again without focus falling out of the drawer, and a member opened and
// closed with Escape, which brings the reader to the same place.
async function openChain(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 })
  await installBackend(page)
  await serve(page, largeChainHere())
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      entity: planningWorkItemEntity(workItemRef),
    }),
  )
  await showChain(page)
  const section = page.locator('.drawer section.chain')
  await expect(section).toBeVisible()
  return section
}

const focusOnPage = (page: Page) => page.evaluate(() => document.activeElement === document.body)

for (const width of [1440, 390]) {
  test(`a long member group opens and closes from the keyboard, focus held, at ${width}px`, async ({
    page,
  }) => {
    const section = await openChain(page, width)
    const group = section.locator('section.chain-group[aria-label="Triage"]')
    const toggle = group.locator('.chain-more')
    await expect(toggle).toHaveText('Show all · 107')
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    const list = await toggle.getAttribute('aria-controls')
    await expect(group.locator('ul')).toHaveAttribute('id', list ?? '')

    // Opened: focus moves to the first row it revealed, inside the drawer's view.
    await toggle.focus()
    await page.keyboard.press('Enter')
    const revealed = group.locator('.chain-row').nth(8)
    await expect(revealed).toBeFocused()
    await expect(revealed).toBeInViewport()
    await expect(toggle).toHaveText('Show fewer')
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(await focusOnPage(page)).toBe(false)

    // Closed: the short list, and focus back on the toggle, brought into view.
    await toggle.focus()
    await page.keyboard.press('Enter')
    await expect(toggle).toBeFocused()
    await expect(toggle).toBeInViewport()
    await expect(group.locator('.chain-row')).toHaveCount(8)
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(await focusOnPage(page)).toBe(false)
  })

  test(`Closing a member returns to the same row and depth in the parent, at ${width}px`, async ({
    page,
  }) => {
    const section = await openChain(page, width)
    const drawer = visibleCard(page)
    const body = drawer.locator('.drawer-frame-body')
    const group = section.locator('section.chain-group[aria-label="Triage"]')
    await group.locator('.chain-more').click()
    const row = group.locator('.chain-row').nth(20)
    const reference = (await row.getAttribute('data-reference')) ?? ''
    await row.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    const before = await body.evaluate((element) => element.scrollTop)
    const rowTop = () =>
      drawer
        .locator(`.chain-row[data-reference="${reference}"]`)
        .evaluate((element) => element.getBoundingClientRect().top)
    const topBefore = await rowTop()
    expect(before).toBeGreaterThan(300)

    await row.focus()
    await page.keyboard.press('Enter')
    const tab = currentWorkspaceTab(page)
    await expect(tab).toHaveAccessibleName(reference)
    await expect(tab.locator('.workspace-label')).toHaveText(reference)
    await expect(row).toBeHidden()
    await page.keyboard.press('Escape')
    await expect(drawer.locator('.head-reference')).toHaveText(workItemRef.reference)

    // The retained parent is at the same depth, with the member's row under focus.
    const back = drawer.locator(`.chain-row[data-reference="${reference}"]`)
    await expect(back).toBeFocused()
    expect(Math.abs((await body.evaluate((element) => element.scrollTop)) - before)).toBeLessThan(2)
    expect(Math.abs((await rowTop()) - topBefore)).toBeLessThan(2)
  })
}
