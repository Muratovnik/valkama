/**
 * The rows a reader is at stay in place on the home page while others come above them (DESIGN.md,
 * «Latest events»): under the pointer, so a press opens the row it was meant for, and among rows
 * scrolled into. Read from their start with the pointer elsewhere, the list moves on.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import type { ActivityEvent } from '@/shared/api/activityApi.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import type { TurnResult } from '@/shared/api/turnResultApi.ts'
import { messages } from '@/shared/i18n/index.ts'

import { outcomeRow } from '../support/outcomes.ts'
import type { OutcomeRow } from '../support/outcomes.ts'
import { turnResult } from '../support/turnResult.ts'
import { installBackend } from './backend.ts'
import { holdBack } from './heldWrite.ts'
import { globalScope, now } from './planningFixtures.ts'
import { asked, installQuestions } from './questionBackend.ts'
import { test } from './test.ts'

const HOME = serializePlatformRoute({ module_id: 'planning', scope: globalScope })
const words = messages.en.home
const WINDOW = { width: 1280, height: 800 }
/** Taller than the whole page, so nothing scrolls until a row has to be held. */
const TALL = { width: 1280, height: 1700 }

const titled = (n: number) => `Event number ${n}.`
const event = (n: number): ActivityEvent => ({
  event_id: n,
  reference: `MAIN-${n}`,
  title: titled(n),
  goal_or_stage: false,
  action: 'transitioned',
  state_category: 'completed',
  author: 'operator',
  at: now,
})
/** What the server has, the newest first; a test adds to it between two reads. */
const history = (count: number) => Array.from({ length: count }, (_, at) => event(count - at))
/** The newest event stands on two lines, so what comes is not all of one height. */
const LONG = 'whose title runs on past one line of the list '.repeat(3).trim()
function arrive(course: ActivityEvent[], count: number) {
  for (let left = count; left > 0; left -= 1) {
    const next = event(course.length + 1)
    course.unshift(left === 1 ? { ...next, title: `${next.title} ${LONG}` } : next)
  }
}

const scroller = (page: Page) => page.locator('[data-scroll-owner="home"]')
const events = (page: Page) => page.getByRole('region', { name: words.events, exact: true })
const rows = (page: Page) => events(page).getByRole('listitem')
const top = (part: Locator) => part.evaluate((element) => element.getBoundingClientRect().top)
const scrolled = (page: Page) => scroller(page).evaluate((box) => box.scrollTop)
/** The window coming back reads every block again, as it does every half a minute. */
const readAgain = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')))

async function openCourse(page: Page, course: ActivityEvent[], size = WINDOW) {
  await page.setViewportSize(size)
  await installBackend(page, { course })
  await page.addInitScript(() => {
    localStorage.setItem('valkama-home-events', JSON.stringify({ kind: 'course' }))
  })
  await page.goto(HOME)
  await expect(rows(page)).toHaveCount(7)
}
/** Puts the pointer on a row and says where the row stands. */
async function pointAt(row: Locator) {
  await row.scrollIntoViewIfNeeded()
  await row.hover()
  return top(row)
}
/** Reads until the list begins with this event. */
async function expectFirst(page: Page, n: number) {
  await readAgain(page)
  await expect(rows(page).first()).toContainText(titled(n))
}

for (const [where, size, at] of [
  ['in the middle of the list', WINDOW, 3],
  ['at its end', WINDOW, 6],
  ['on a page shorter than the window', TALL, 3],
  ['at the end of such a page', TALL, 6],
] as const)
  test(`the row under the pointer stays there and opens on a press, ${where}`, async ({ page }) => {
    const course = history(12)
    await openCourse(page, course, size)
    const title = titled(12 - at)
    const row = rows(page).filter({ hasText: title })
    await expect(rows(page).nth(at)).toContainText(title)
    const address = (await row.getByRole('link').getAttribute('href')) ?? ''
    const before = await pointAt(row)
    for (const length of [14, 17]) {
      arrive(course, length - course.length)
      await expectFirst(page, length)
      expect(Math.abs((await top(row)) - before)).toBeLessThan(1)
    }
    await page.mouse.down()
    await page.mouse.up()
    await expect(page).toHaveURL(address)
  })

test('read from its start with the pointer elsewhere, the list moves on and keeps its seven rows', async ({
  page,
}) => {
  const course = history(12)
  await openCourse(page, course)
  await rows(page).last().scrollIntoViewIfNeeded()
  await events(page).getByRole('heading', { name: words.events }).hover()
  const [start, place] = [await top(rows(page).first()), await scrolled(page)]
  arrive(course, 2)
  await expectFirst(page, 14)
  await expect(rows(page)).toHaveCount(7)
  expect(Math.abs((await top(rows(page).first())) - start)).toBeLessThan(1)
  expect(await scrolled(page)).toBe(place)
})

const AWAY = { x: 2, y: 2 }
for (const [where, n, pointer] of [
  ['with no pointer on them', 25, AWAY],
  ['with no pointer on them at the end of the page', 14, AWAY],
  ['under the pointer', 25, { x: 700, y: 400 }],
] as const)
  test(`rows scrolled into stay, ${where}`, async ({ page }) => {
    const course = history(40)
    await openCourse(page, course)
    await events(page).getByRole('button', { name: words.eventsMore }).click()
    await expect(rows(page)).toHaveCount(27)
    const row = rows(page).filter({ hasText: titled(n) })
    await row.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    await page.mouse.move(pointer.x, pointer.y)
    expect(await top(rows(page).first())).toBeLessThan(0)
    const before = await top(row)
    arrive(course, 3)
    await expectFirst(page, 43)
    expect(Math.abs((await top(row)) - before)).toBeLessThan(1)
  })

test('what a held row took is given back out of sight: nothing jumps as the pointer leaves', async ({
  page,
}) => {
  const course = history(12)
  await openCourse(page, course, TALL)
  const row = rows(page).filter({ hasText: titled(10) })
  const before = await pointAt(row)
  const room = () => scroller(page).evaluate((box) => box.scrollHeight - box.clientHeight)
  expect(await room()).toBe(0)
  arrive(course, 3)
  await expectFirst(page, 15)
  const place = await scrolled(page)
  expect(place).toBeGreaterThan(0)
  await page.mouse.move(AWAY.x, AWAY.y)
  arrive(course, 1)
  const start = await top(rows(page).first())
  await expectFirst(page, 16)
  expect(await scrolled(page)).toBe(place)
  expect(Math.abs((await top(rows(page).first())) - start)).toBeLessThan(1)
  expect(await top(row)).toBeGreaterThan(before)
  await scroller(page).evaluate((box) => box.scrollTo({ top: 0 }))
  await expect.poll(room).toBe(0)
})

test('the list is back to seven rows once the rest are out of sight', async ({ page }) => {
  const course = history(12)
  await openCourse(page, course)
  await pointAt(rows(page).nth(5))
  arrive(course, 4)
  await expectFirst(page, 16)
  await expect(rows(page)).toHaveCount(11)
  await page.mouse.move(AWAY.x, AWAY.y)
  await scroller(page).evaluate((box) => box.scrollTo({ top: 0 }))
  await readAgain(page)
  await expect(rows(page)).toHaveCount(7)
})

test('another space starts from the top again, however long the list had grown', async ({
  page,
}) => {
  const course = history(12)
  await page.setViewportSize(TALL)
  await installBackend(page, { course, includeEmptySpace: true })
  await page.addInitScript(() => {
    localStorage.setItem('valkama-home-events', JSON.stringify({ kind: 'course' }))
  })
  await page.goto(HOME)
  await pointAt(rows(page).nth(5))
  arrive(course, 4)
  await expectFirst(page, 16)
  await expect(rows(page)).toHaveCount(11)
  await events(page).getByRole('combobox', { name: words.eventsSpace }).click()
  await page.getByRole('option').nth(1).click()
  await expect(rows(page)).toHaveCount(7)
})

test('an outcome and a reply under the pointer stay as well', async ({ page }) => {
  const outcomes: OutcomeRow[] = [1, 2, 3, 4].map((n) => outcomeRow(`MAIN-${n}`, { at: now }))
  const replies: TurnResult[] = [9, 8, 7, 6, 5, 4, 3, 2].map((n) =>
    turnResult(n, { title: `Conversation ${n}.`, message: `Answer ${n}` }),
  )
  await page.setViewportSize(WINDOW)
  await page.clock.setFixedTime(now)
  await installBackend(page, { outcomes })
  await page.route('**/api/planning/turn-results?*', (route) =>
    route.fulfill({ json: { items: replies, has_more: false } }),
  )
  await page.goto(HOME)
  await expect(rows(page)).toHaveCount(4)
  const outcome = rows(page).filter({ hasText: 'Work MAIN-3' })
  const first = await pointAt(outcome)
  outcomes.unshift(outcomeRow('MAIN-5', { at: now }))
  await readAgain(page)
  await expect(rows(page)).toHaveCount(5)
  expect(Math.abs((await top(outcome)) - first)).toBeLessThan(1)

  await events(page).getByRole('radio', { name: words.eventsKind.replies }).click()
  await expect(rows(page)).toHaveCount(7)
  const reply = rows(page).filter({ hasText: 'Conversation 3.' })
  const second = await pointAt(reply)
  replies.unshift(turnResult(10, { title: 'Conversation 10.', message: 'Answer 10' }))
  await readAgain(page)
  await expect(rows(page).first()).toContainText('Conversation 10.')
  expect(Math.abs((await top(reply)) - second)).toBeLessThan(1)
})

test('a question that comes above the list leaves the row under the pointer in place', async ({
  page,
}) => {
  const questions = [asked()]
  await openCourse(page, history(12))
  await installQuestions(page, questions)
  await page.reload()
  const waiting = page.getByRole('region', { name: words.waiting, exact: true })
  await expect(waiting.getByRole('listitem')).toHaveCount(1)
  const row = rows(page).nth(2)
  const before = await pointAt(row)
  for (const n of [2, 3, 4, 5])
    questions.push(asked({ request_id: `22222222-2222-4222-8222-00000000000${n}` }))
  await readAgain(page)
  await expect(waiting.getByRole('listitem')).toHaveCount(5)
  expect(Math.abs((await top(row)) - before)).toBeLessThan(1)
})

test('a page still being read opens at its top, whatever row comes under a resting pointer', async ({
  page,
}) => {
  const { held, release } = holdBack()
  await page.setViewportSize(WINDOW)
  await installBackend(page, { course: history(12) })
  await installQuestions(
    page,
    [1, 2, 3, 4].map((n) => asked({ request_id: `22222222-2222-4222-8222-00000000000${n}` })),
  )
  // The questions stand above the list and here are read last.
  await page.route('**/api/modules/planning/requests?*', async (route) => {
    await held
    await route.fallback()
  })
  await page.addInitScript(() => {
    localStorage.setItem('valkama-home-events', JSON.stringify({ kind: 'course' }))
  })
  await page.goto(serializePlatformRoute({ module_id: 'analytics', scope: globalScope }))
  await page.mouse.move(700, 700)
  await page.getByRole('button', { name: 'Home', exact: true }).press('Enter')
  await expect(rows(page)).toHaveCount(7)
  await expect(events(page).locator('li:hover')).toHaveCount(1)
  const start = await top(rows(page).first())
  release()
  await expect(page.getByRole('region', { name: words.waiting }).getByRole('listitem')).toHaveCount(
    4,
  )
  expect(Math.abs((await top(rows(page).first())) - start)).toBeGreaterThan(1)
  expect(await scrolled(page)).toBe(0)
})
