/**
 * «In progress» of a space whose coordinator holds fifty-one tasks and works on two, in the
 * built application: the column counts and shows the two, and the forty-nine that wait stand
 * folded under them, each saying what for. The same tasks read the same in the lanes, the list
 * and the graph, a search shows what it finds among the folded ones, and a read that moves a
 * task from one part to the other takes neither the reader's place nor their focus.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { boardRoute, drag, openBoard, shot, tiles } from './boardPage.ts'
import { serve } from './columnFoldFixture.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { installStreamDouble } from './streamDouble.ts'
import { test } from './test.ts'
import { liveWork, otherWork, takenWork, waiting, withoutWork, working } from './waitingFixture.ts'

const everything = [...takenWork, ...otherWork]
const column = (page: Page) => page.locator('.work-item-column[data-state="dev"]')
const group = (page: Page) => column(page).locator('[data-waiting-toggle]')
const scroller = (page: Page) => column(page).locator('[data-column-scroll]')
const openTarget = (page: Page, reference: string) =>
  column(page).locator(`[data-board-tile="${reference}"] .tile-open`)

/** Where the top of something on screen stands. */
async function topOf(what: Locator) {
  const box = await what.boundingBox()
  if (!box) throw new Error('a tile is not on screen')
  return box.y
}

/** The board of the space, its read answering with what `work` holds at the time. */
function open(
  page: Page,
  width: number,
  { items = everything, unplaced = 2 }: { items?: readonly object[]; unplaced?: number } = {},
) {
  return serve(page, 'ru', width, {
    work: () => items,
    said: () => ({ live_work: liveWork, unplaced_agents: unplaced }),
  })
}

/** Delivers the space's read again with other items, as its stream does; what it changes is drawn. */
async function liveBoard(page: Page) {
  const stream = await installStreamDouble(page)
  const answered = page.waitForResponse((response) => response.url().includes('/api/planning?'))
  await openBoard(page, {})
  const response = await answered
  const read = (await response.json()) as object
  let revision = 0
  return async (items: readonly object[]) => {
    revision += 1
    await stream.deliver(
      JSON.stringify({ ...read, work_items: items, revision: String(revision).padStart(64, '0') }),
    )
  }
}

for (const width of [1440, 1280, 620, 390])
  test(`the column shows the work under way and folds what waits at ${width}px`, async ({
    page,
  }, info) => {
    await open(page, width)
    await openBoard(page, {})
    await column(page).scrollIntoViewIfNeeded()
    const head = column(page).locator('.column-head')
    await expect(head.locator('[data-column-total]')).toHaveText('2')
    await expect(head.locator('[data-unplaced-agents]')).toHaveText('ещё 2 без задачи')
    await expect(group(page)).toHaveText(/Ждут · 49\s*вашего ответа: 2/u)
    expect(await tiles(column(page))).toEqual(['MAIN-701', 'MAIN-702'])
    await expectNoSilentClipping(page, `the column at ${width}px`, '.work-item-column')
    // The agents on no known task take no room of their own: the first tile stands as beside it.
    const top = (state: string) =>
      topOf(page.locator(`[data-state="${state}"] [data-board-tile]`).first())
    expect(await top('dev')).toBe(await top('ready'))

    await group(page).click()
    await expect(openTarget(page, 'MAIN-703')).toBeVisible()
    await expectNoSilentClipping(page, `the open group at ${width}px`, '.work-item-column')
    await page.screenshot(shot(info, `board-waiting-${width}.png`))
    // Every one of them can be reached, drawn as the scroll nears it.
    await expect
      .poll(async () => {
        await scroller(page).evaluate((box) => box.scrollTo(0, box.scrollHeight))
        return column(page).locator('[data-board-tile]').count()
      })
      .toBe(51)

    await page.goto(boardRoute())
    await expect(group(page)).toHaveAttribute('aria-expanded', 'true')
  })

test('nothing in work leaves no empty column', async ({ page }) => {
  await open(page, 1440, { items: takenWork.slice(2), unplaced: 0 })
  await openBoard(page, {})
  await expect(column(page).locator('[data-nobody-works]')).toHaveText('Сейчас никто не работает')
  await expect(openTarget(page, 'MAIN-703')).toBeVisible()
  await expect(page.locator('[data-unplaced-agents]')).toHaveCount(0)
})

test('an answer that says nothing of the work leaves the column whole', async ({ page }) => {
  await open(page, 1440, { items: withoutWork(everything), unplaced: 0 })
  await openBoard(page, {})
  await expect(column(page).locator('[data-column-total]')).toHaveText('51')
  await expect(group(page)).toHaveCount(0)
  await expect(openTarget(page, 'MAIN-703')).toBeVisible()
})

test('a search shows what it finds among the folded tasks, and leaves them folded after', async ({
  page,
}) => {
  await open(page, 1440)
  await openBoard(page, {})
  await expect(group(page)).toHaveAttribute('aria-expanded', 'false')
  const search = page.getByPlaceholder('Поиск по номеру или названию')
  await search.fill('MAIN-740')
  await expect(openTarget(page, 'MAIN-740')).toBeVisible()
  await search.fill('')
  await expect(group(page)).toHaveAttribute('aria-expanded', 'false')
  expect(await tiles(column(page))).toEqual(['MAIN-701', 'MAIN-702'])
})

test('a task that waits is dragged to another state, and into its own column moves nothing', async ({
  page,
}) => {
  const moves = await open(page, 1440)
  await openBoard(page, {})
  await group(page).click()
  const row = (reference: string) => column(page).locator(`li[data-reference="${reference}"]`)
  await drag(page, { from: row('MAIN-703'), to: row('MAIN-701'), where: 'top', refused: true })
  await expect(page.locator('.work-item-board')).not.toHaveClass(/dragging/u)
  expect(moves).toEqual([])
  await expect(column(page).locator('[data-board-tile]').nth(2)).toContainText('MAIN-703')
  await drag(page, {
    from: row('MAIN-703'),
    to: page.locator('li[data-reference="MAIN-752"]'),
    where: 'bottom',
  })
  await expect.poll(() => moves).toEqual([{ reference: 'MAIN-703', state: 'ready' }])
})

test('a read that stops a task’s work keeps the reader’s place and their focus', async ({
  page,
}) => {
  await open(page, 1440)
  const deliver = await liveBoard(page)
  const stopped = [waiting(701, 'idle', 1), ...everything.slice(1)]

  // Folded, the task goes under the group's head, and focus with it.
  await openTarget(page, 'MAIN-701').focus()
  await deliver(stopped)
  await expect(group(page)).toHaveText(/Ждут · 50/u)
  await expect(group(page)).toBeFocused()

  // Open, a task above the reader changes parts, and what they read stands where it stood.
  await page.keyboard.press('Enter')
  await openTarget(page, 'MAIN-715').focus()
  const place = () => topOf(openTarget(page, 'MAIN-715'))
  await openTarget(page, 'MAIN-715').evaluate((tile) => tile.scrollIntoView({ block: 'center' }))
  const before = await place()
  const [first, , ...rest] = everything
  await deliver([first, waiting(702, 'merged', 1), ...rest])
  await expect(column(page).locator('[data-column-total]')).toHaveText('1')
  await expect(openTarget(page, 'MAIN-715')).toBeFocused()
  expect(Math.abs((await place()) - before)).toBeLessThanOrEqual(1)

  // The task focus stands on starts to be worked on: focus goes up with it, the scroll does not.
  await deliver(everything.map((item, at) => (at === 14 ? working(715) : item)))
  await expect(column(page).locator('[data-column-total]')).toHaveText('3')
  await expect(openTarget(page, 'MAIN-715')).toBeFocused()
})

test('the lanes, the list and the graph read the same tasks as the column does', async ({
  page,
}, info) => {
  await open(page, 1440)
  await page.goto(boardRoute({ group: 'project' }))
  const cell = page.locator('.lane-cell[data-state="dev"]')
  await expect(cell.locator('[data-waiting-toggle]')).toHaveText(/Ждут · 49/u)
  expect(await tiles(cell)).toEqual(['MAIN-701', 'MAIN-702'])
  const head = page.locator('.lanes-head')
  await expect(head.locator('[data-column-waiting]')).toHaveText('ждут 49')
  // Short of room, the agents give way and the state's name does not.
  const name = head.getByText('В работе', { exact: true })
  // Whole pixels round away the fraction that already draws an ellipsis.
  const cut = await name.evaluate((el) => {
    const words = document.createRange()
    words.selectNodeContents(el)
    return words.getBoundingClientRect().width - el.getBoundingClientRect().width
  })
  expect(cut).toBeLessThan(0.01)
  await page.screenshot(shot(info, 'lanes-waiting-1440.png'))
  await cell.locator('[data-waiting-toggle]').click()
  expect(await tiles(cell)).toHaveLength(5)
  await expect(cell.locator('.lane-more')).toHaveText('Показать все · 51')
  await page.screenshot(shot(info, 'lanes-waiting-open-1440.png'))
  await cell.locator('.lane-more').click()
  await expect(cell.locator('[data-board-tile]')).toHaveCount(51)
  await expect(cell.locator('[data-board-tile="MAIN-706"] .tile-open')).toBeFocused()

  await page.goto(boardRoute({ view: 'list' }))
  const row = (reference: string) => page.locator(`tr:has([data-reference="${reference}"])`).first()
  await expect(row('MAIN-701')).toContainText('В работе')
  await expect(row('MAIN-703')).toContainText('4 коммита не в основной ветке')
  await expect(row('MAIN-703')).toContainText('Ждёт')
  await expect(row('MAIN-703')).not.toContainText('В работе')

  await page.goto(boardRoute({ view: 'graph' }))
  const counts = page.locator('.graph-frame-counts')
  await expect(counts).toContainText('2 в работе')
  await expect(counts).toContainText('49 ждут')
  await page.screenshot(shot(info, 'graph-waiting-1440.png'))
})
