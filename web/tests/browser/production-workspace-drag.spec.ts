import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import { liveFrame, liveSession, liveSpace } from '../support/liveFrame.ts'
import { installBackend } from './backend.ts'
import { boardRoute, shot } from './boardPage.ts'
import { box as bounds } from './editorPage.ts'
import { frames } from './frames.ts'
import { installLiveStreams, unfoldConversations } from './liveWorkPage.ts'
import { identity, spaceRef, workItem } from './planningFixtures.ts'
import { serveTitles } from './sessionNamesRoute.ts'
import { transcriptFixture } from './sessionTranscriptFixture.ts'
import { test } from './test.ts'
import { firstSpace, serveTwoSpaces } from './twoSpaces.ts'
import { paneCommand, visibleCard } from './workspacePage.ts'
import { expectTabStart, openBeside, placeCardRight } from './workspacePlacement.ts'

async function startDrag(tab: Locator, x: number, y: number, kind: string) {
  const page = tab.page()
  const box = await bounds(tab)
  const grab = { x: box.width / 3, y: box.height / 3 }
  const ghost = page.locator('[data-workspace-ghost]')
  await page.mouse.move(box.x + grab.x, box.y + grab.y)
  await page.mouse.down()
  await page.mouse.move(box.x + grab.x + 3, box.y + grab.y)
  await expect(ghost).toHaveCount(0)
  await page.mouse.move(x, y, { steps: 8 })
  await expect(page.locator(`[data-workspace-drop="${kind}"]`)).toBeVisible()
  await expect(ghost).toBeVisible()
  await expect(ghost).toHaveAttribute('aria-hidden', 'true')
  await expect(ghost).toHaveCSS('pointer-events', 'none')
  const copy = await bounds(ghost)
  expect(Math.abs(copy.width - box.width)).toBeLessThanOrEqual(1)
  expect(Math.abs(copy.height - box.height)).toBeLessThanOrEqual(1)
  expect(Math.abs(copy.x + grab.x - x)).toBeLessThanOrEqual(1)
  expect(Math.abs(copy.y + grab.y - y)).toBeLessThanOrEqual(1)
  return ghost
}

test('a long tab keeps both the shared beginning and its own words as the strip scrolls underneath', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 895 })
  await serveTwoSpaces(page)
  const streams = await installLiveStreams(page, { sendOnOpen: true })
  await transcriptFixture(page, true)
  await page.goto(firstSpace())
  const titles = ['notes', 'plan', 'groups', 'charts', 'messages'].map(
    (part) =>
      `Check how the filters and scope are restored when returning from ${part} in the project workspace`,
  )
  const sessions = titles.map((title, i) => liveSession(identity(101 + i), { title }))
  await serveTitles(page, titles, (i) => identity(101 + i))
  await streams.live(liveFrame([liveSpace(spaceRef.space_key, [], { sessions })]))
  await unfoldConversations(page, spaceRef.space_key)
  for (const [i, title] of titles.entries()) {
    await page.locator(`[data-nav-session="${identity(101 + i)}"]`).press('Enter')
    await expect(
      page.getByRole('tab', { selected: true, name: new RegExp(title, 'u') }),
    ).toBeVisible()
  }
  await page.setViewportSize({ width: 840, height: 720 })
  const strip = page.locator('[data-workspace-tabs] [data-choice-strip]')
  const tab = strip.getByRole('tab', { selected: true })
  const left = () => strip.evaluate((node) => node.scrollLeft)
  await expect.poll(left).toBeGreaterThan(300)
  await expect(tab).toBeInViewport({ ratio: 0.98 })
  const frame = await bounds(strip)
  const source = await bounds(tab)
  const x = Math.floor(source.x + source.width / 3)
  const y = Math.floor(source.y + source.height / 2)
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(frame.x + 12, y, { steps: 8 })
  const ghost = page.locator('[data-workspace-ghost]')
  await expect(ghost).toBeVisible()
  const carried = await bounds(ghost)
  await expect.poll(left).toBe(0)
  expect(await bounds(ghost)).toEqual(carried)
  expect(Math.abs(carried.x + x - source.x - frame.x - 12)).toBeLessThan(1.1)
  for (const copy of [tab, ghost]) {
    const parts = copy.locator('.workspace-label .one-line')
    await expect(parts).toHaveCount(2)
    await expectTabStart(parts.first(), 'Chec')
    await expect(parts.last()).toContainText('messages')
    await expectTabStart(parts.last(), 'mess')
    // Both sides need room for a few letters plus the ellipsis.
    const widths = await parts.evaluateAll((elements) =>
      elements.map((node) => node.clientWidth / Number.parseFloat(getComputedStyle(node).fontSize)),
    )
    expect(Math.min(...widths)).toBeGreaterThanOrEqual(3)
    expect(
      await copy
        .locator('.workspace-label')
        .evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBeLessThanOrEqual(1)
  }
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(ghost).toHaveCount(0)
  await expect(tab).toBeInViewport()
  await expect(tab).toBeFocused()
})

test('folding keeps typing in the focused pane and preserves the other draft', async ({ page }) => {
  const { card, filter, right } = await openBeside(page)
  const draft = card.locator('.discussion-form').getByRole('textbox')
  await draft.fill('Check these columns')
  const history = await page.evaluate(() => window.history.length)
  await filter.click()
  await page.keyboard.press('End')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(right).toBeHidden()
  await expect(filter).toBeFocused()
  await page.keyboard.type('x')
  await expect(filter).toHaveValue(`${workItem.reference}x`)
  expect(await page.evaluate(() => window.history.length)).toBe(history)
  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(draft).toHaveValue('Check these columns')
  await draft.click()
  await page.keyboard.press('End')
  await page.setViewportSize({ width: 320, height: 640 })
  await expect(filter).toBeHidden()
  await expect(draft).toBeFocused()
  await page.keyboard.type('!')
  await expect(draft).toHaveValue('Check these columns!')
})

for (const { group, width, enter } of [
  { group: 'none', width: 760, enter: (button: Locator) => button.click() },
  { group: 'goal', width: 1024, enter: (button: Locator) => button.press('Enter') },
]) {
  test(`opening a card keeps its tile in sight once as the board narrows at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 895 })
    await installBackend(page)
    await page.goto(boardRoute({ group }))
    const tile = page.locator(`[data-board-tile="${workItem.reference}"]`)
    const button = tile.locator('.tile-open')
    await expect(tile).toBeInViewport({ ratio: 0.99 })
    await enter(button)
    await placeCardRight(page)
    const card = visibleCard(page)
    await expect(card).toBeVisible()
    await expect(button).toHaveAttribute('aria-current', 'true')
    await expect(tile.getByText('Open in next pane')).toBeInViewport({ ratio: 1 })
    await expect(tile).toBeInViewport({ ratio: 0.99 })
    // Both panes are scrolled. Moving just the tab must leave each reader in place.
    const draft = card.locator('.discussion-form').getByRole('textbox')
    await draft.fill('Keep this part of the task in sight')
    await draft.scrollIntoViewIfNeeded()
    await expect(draft).toBeInViewport({ ratio: 0.99 })
    const tabs = page.getByRole('tablist', { name: 'Open tabs' }).getByRole('tab')
    const tab = tabs.filter({ hasText: workItem.reference })
    const positions = async () => {
      const [item, editor] = await Promise.all([bounds(tile), bounds(draft)])
      return { tile: item.x, draft: editor.y }
    }
    const reading = await positions()
    await paneCommand(page, 'Swap panes')
    await expect(tabs.first()).toContainText(workItem.reference)
    await expect(tab).toBeFocused()
    await expect(draft).toBeInViewport({ ratio: 0.99 })
    await paneCommand(page, 'Swap panes')
    await expect(tabs.last()).toContainText(workItem.reference)
    await expect(tab).toBeFocused()
    await expect.poll(positions).toEqual(reading)
    // A deliberate scroll to an empty drop target after the split is the reader's.
    const board = page.locator('[data-board-columns]')
    const empty = board.locator(`[data-column-track="${identity(900)}"]`)
    await expect(empty).not.toBeInViewport({ ratio: 0.99 })
    await board.hover()
    await page.mouse.wheel(-width, 0)
    await expect(empty).toBeInViewport({ ratio: 0.99 })
    // The next column can still show an edge. What must stay put is the empty one.
    const inset = async () => {
      const [first, frame] = await Promise.all([bounds(empty), bounds(board)])
      return first.x - frame.x
    }
    const resting = await inset()
    const before = await bounds(board)
    // Stay on the same side of the navigation rail's breakpoint.
    await page.setViewportSize({ width: width - 16, height: 895 })
    await expect(board).toBeVisible()
    await expect.poll(() => bounds(board).then((box) => box.width)).toBeLessThan(before.width)
    await frames(board)
    await expect(empty).toBeInViewport({ ratio: 0.99 })
    expect(await inset()).toBeCloseTo(resting, 0)
    await expect(button).toHaveAttribute('aria-current', 'true')
    await expect(draft).toHaveValue('Keep this part of the task in sight')
  })
}

test('the card keeps the board in reach and offers assignment from the unassigned holder', async ({
  page,
}, info) => {
  const { card, left, right, filter, tile, original } = await openBeside(page)
  const tabs = page.getByRole('tablist', { name: 'Open tabs' })
  await expect(tabs).toHaveCount(2)
  const current = tabs.getByRole('tab', { name: /MAIN-264/u, selected: true })
  const other = tabs.getByRole('tab', { name: /Work/u, selected: true })
  await page.mouse.move(1, 1)
  await expect(tile.getByText('Open in next pane')).toBeVisible()
  await expect(tile).not.toHaveCSS('background-color', original)
  await expect(tile).toHaveCSS('box-shadow', 'none')
  await expect(current).not.toHaveCSS(
    'background-color',
    await other.evaluate((node) => getComputedStyle(node).backgroundColor),
  )
  await expect(current).toHaveCSS('box-shadow', 'none')
  const priority = card.getByRole('combobox', { name: /^Priority:/u })
  const state = card.getByRole('combobox', { name: /^State:/u })
  const claim = card
    .locator('[data-fact="holder"]')
    .getByRole('button', { name: 'Unassigned', exact: true })
  await expect(claim).toHaveAttribute('aria-haspopup', 'menu')
  await claim.click()
  await expect(page.getByRole('menuitem', { name: 'Assign to me' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(claim).toBeFocused()
  const first = await bounds(priority)
  const second = await bounds(state)
  // One under another, on one edge.
  expect(Math.abs(first.x - second.x)).toBeLessThan(1)
  expect(Math.abs(first.y - second.y)).toBeGreaterThanOrEqual(first.height)
  const text = await bounds(card.getByText(workItem.description, { exact: true }))
  // Under the rows of facts the description still starts in the pane's upper two thirds.
  expect(text.y).toBeLessThan(590)
  await page.screenshot(shot(info, 'card-beside-board.png'))
  await filter.focus()
  await expect(left).toHaveAttribute('data-workspace-active', 'true')
  await claim.focus()
  await expect(right).toHaveAttribute('data-workspace-active', 'true')
  await page.setViewportSize({ width: 760, height: 885 })
  await expect(filter).toBeVisible()
  await expect(claim).toBeInViewport({ ratio: 0.99 })
  await page.setViewportSize({ width: 390, height: 885 })
  await expect(filter).toBeHidden()
  await expect(claim).toBeVisible()
  await page.setViewportSize({ width: 1643, height: 885 })
  await expect(filter).toHaveValue(workItem.reference)
})

test('drag preview cancels, rejoins, splits and reorders a dirty card without losing its draft', async ({
  page,
}, info) => {
  const { card, filter } = await openBeside(page)
  const draft = card.locator('.discussion-form').getByRole('textbox')
  await draft.fill('Review these two columns')
  const strip = page.getByRole('tablist', { name: 'Open tabs' })
  const source = strip.getByRole('tab', { name: /Work/u })
  const tab = strip.getByRole('tab', { name: /MAIN-264/u })
  const panes = page.locator('[data-workspace-panes]')
  const area = await bounds(panes)
  const corner = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--radius-shell').trim(),
  )
  expect(Number.parseFloat(corner)).toBeGreaterThan(0)
  await expect(panes).toHaveCSS('border-top-left-radius', corner)
  const y = area.y + area.height / 3
  const left = area.x + area.width / 4
  const right = area.x + (area.width * 3) / 4
  // Cancelling a drag of the other tab must leave focus on the target of Delete and Move.
  await expect(tab).toHaveAttribute('aria-selected', 'true')
  const ghost = await startDrag(source, right, y, 'join')
  await expect(ghost).toContainText('MAIN')
  await expect(ghost).not.toContainText('MAIN-264')
  await expect(strip.getByRole('tab')).toHaveCount(2)
  await page.keyboard.press('Escape')
  await expect(ghost).toHaveCount(0)
  await page.mouse.up()
  await expect(tab).toHaveAttribute('aria-selected', 'true')
  await expect(tab).toBeFocused()
  await startDrag(tab, left, area.y + area.height / 2, 'join')
  const highlighted = page.locator('[data-workspace-drop]')
  await expect(highlighted).toHaveCount(1)
  const hint = await bounds(highlighted)
  const carried = await bounds(ghost)
  await page.mouse.move(left, area.y + area.height / 2 + 3, { steps: 3 })
  expect(await bounds(highlighted)).toEqual(hint)
  const shifted = await bounds(ghost)
  expect(shifted.y - carried.y).toBeCloseTo(3)
  await expect(page.locator('[data-workspace-zone]')).toHaveText(['', ''])
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(page.locator('[data-workspace-drop]')).toHaveCount(0)
  await expect(filter).toBeVisible()
  await expect(draft).toHaveValue('Review these two columns')
  await startDrag(tab, left, y, 'join')
  await page.mouse.up()
  await expect(filter).toBeHidden()
  await expect(panes).toHaveCSS('border-top-left-radius', corner)
  await expect(draft).toHaveValue('Review these two columns')
  await expect(strip).toHaveCount(1)
  await expect(tab).toBeFocused()
  await page.keyboard.press('Alt+Shift+ArrowLeft')
  await expect(strip.getByRole('tab').first()).toHaveAccessibleName(/MAIN-264/u)
  await page.keyboard.press('Alt+Shift+ArrowRight')
  await expect(strip.getByRole('tab').first()).toHaveAccessibleName(/Work/u)
  await expect(page.getByRole('separator', { name: /Left pane width/u })).toHaveCount(0)
  await startDrag(tab, area.x + 30, y, 'left')
  await expect(highlighted).toHaveCount(1)
  await expect(page.locator('[data-workspace-zone]')).toHaveText([''])
  await expect(ghost).toContainText('MAIN-264')
  await expect(ghost).toContainText('●')
  const prior = await bounds(ghost)
  await page.mouse.move(area.x + 70, y + 23)
  const later = await bounds(ghost)
  expect(Math.abs(later.x - prior.x - 40)).toBeLessThanOrEqual(1)
  expect(Math.abs(later.y - prior.y - 23)).toBeLessThanOrEqual(1)
  await page.screenshot(shot(info, 'split-preview.png'))
  await page.mouse.up()
  await expect(ghost).toHaveCount(0)
  await expect(page.locator('[data-workspace-side="left"] [data-workspace-card]')).toBeVisible()
  await expect(panes).toHaveCSS('border-top-left-radius', corner)
  await expect(filter).toHaveValue(workItem.reference)
  const board = await bounds(source)
  await startDrag(tab, board.x + 5, board.y + board.height / 2, 'order')
  const destinationZone = await bounds(page.locator('[data-workspace-zone]').last())
  const mark = page.locator('[data-workspace-drop="order"]')
  const insertion = await bounds(mark)
  await expect(highlighted).toHaveCount(1)
  const mid = destinationZone.x + destinationZone.width / 2
  await page.mouse.move(mid, destinationZone.y - 1, { steps: 10 })
  await page.mouse.move(mid, destinationZone.y + 1, { steps: 2 })
  await expect(page.locator('[data-workspace-drop="top"]')).toBeVisible()
  await page.mouse.move(mid, destinationZone.y - 1, { steps: 2 })
  await page.mouse.move(board.x + 5, destinationZone.y - 1, { steps: 10 })
  expect(await bounds(mark)).toEqual(insertion)
  await expect(highlighted).toHaveCount(1)
  await page.mouse.up()
  await expect(ghost).toHaveCount(0)
  await expect(strip.getByRole('tab').first()).toHaveAccessibleName(/MAIN-264/u)
  await expect(tab).toBeFocused()
  await tab.press('Alt+Shift+ArrowRight')
  await expect(strip.getByRole('tab').first()).toHaveAccessibleName(/Work/u)
  await expect(tab).toBeFocused()
  await expect(draft).toHaveValue('Review these two columns')
  await expect(filter).toBeHidden()
  await expect(strip).toHaveCount(1)
  await source.click()
  await expect(filter).toHaveValue(workItem.reference)
  await tab.click()
  const destination = await bounds(panes)
  await startDrag(
    tab,
    destination.x + destination.width * 0.8,
    destination.y + destination.height / 2,
    'right',
  )
  await page.mouse.up()
  await expect(strip).toHaveCount(2)
  await expect(filter).toHaveValue(workItem.reference)
  await expect(draft).toHaveValue('Review these two columns')
})

test('a vertical split keeps both readers and a separate board across a narrow visit', async ({
  page,
}, info) => {
  const { card, filter, left, right } = await openBeside(page)
  const radius = await left.evaluate((panel) => getComputedStyle(panel).borderStartStartRadius)
  expect(Number.parseFloat(radius)).toBeGreaterThan(0)
  await expect(left).toHaveCSS('border-start-end-radius', radius)
  await expect(right).toHaveCSS('border-start-end-radius', '0px')
  const draft = card.locator('.discussion-form').getByRole('textbox')
  await draft.fill('Keep this while moving')
  const zones = page.locator('[data-workspace-zone]')
  await page.locator('.nav-item.module-analytics').click()
  const analytics = page.locator('[data-workspace-tabs]').getByRole('tab', { name: /Analytics/u })
  await expect(analytics).toHaveAttribute('aria-selected', 'true')
  const here = await bounds(zones.last())
  const tab = page.locator('[data-workspace-tabs]').getByRole('tab', { name: /MAIN-264/u })
  await tab.click()
  const box = await bounds(tab)
  await page.mouse.move(box.x + box.width / 3, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 3 + 18, box.y + box.height / 2)
  await expect(page.locator('[data-workspace-ghost]')).toBeVisible()
  await expect(zones.locator('[data-workspace-drop]')).toHaveCount(0)
  await page.mouse.move(here.x + here.width / 2, here.y + here.height - 65)
  await expect(zones.locator('[data-workspace-drop]')).toHaveCount(1)
  await expect(zones.last().locator('[data-workspace-drop="bottom"]')).toBeVisible()
  await expect(zones).toHaveText(['', ''])
  const preview = await bounds(page.locator('[data-workspace-drop="bottom"]'))
  await page.mouse.up()
  await expect(zones).toHaveCount(3)
  expect(await bounds(zones.last())).toEqual(preview)
  await expect(filter).toHaveValue(workItem.reference)
  const upper = page.locator(`[id="${await analytics.getAttribute('aria-controls')}"]`)
  await expect(upper).toHaveCSS('border-bottom-left-radius', radius)
  await expect(upper).toHaveCSS('border-bottom-right-radius', '0px')
  await expect(left).toHaveCSS('border-bottom-right-radius', '0px')
  const horizontal = page.getByRole('separator', { name: /Top pane height/u })
  await expect(horizontal).toHaveAttribute('aria-orientation', 'horizontal')
  const boundary = await bounds(horizontal)
  const line = () => bounds(horizontal).then((box) => box.y)
  await horizontal.press('ArrowDown')
  await expect.poll(line).toBeGreaterThan(boundary.y)
  await expect(analytics).toHaveAttribute('aria-selected', 'true')
  await expect(draft).toHaveValue('Keep this while moving')
  await page.screenshot(shot(info, 'three-groups.png'))
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(zones).toHaveCount(1)
  await expect(tab).toBeInViewport()
  await page.setViewportSize({ width: 1643, height: 885 })
  await expect(zones).toHaveCount(3)
  await expect.poll(line).toBeGreaterThan(boundary.y)
  await expect(left).toHaveCSS('border-start-end-radius', radius)
  await expect(analytics).toBeInViewport()
  await analytics.press('Delete')
  await expect(horizontal).toHaveCount(0)
  await expect(zones).toHaveCount(2)
  await expect(draft).toHaveValue('Keep this while moving')
  await expect(filter).toHaveValue(workItem.reference)
})
