/**
 * «Needs my answer» as a section of the workspace, in the built app: the list and the question on
 * show side by side with what its task has come to, an address that returns to the same question,
 * a draft that outlives every way of leaving it, and the narrow form, where the two stand in turn.
 */
import { expect } from '@playwright/test'
import type { Browser, Locator, Page } from '@playwright/test'

import { parsePlatformRoute, serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { installDocuments, LINK } from './documentBackend.ts'
import {
  firstOnShow,
  inboxTab,
  openRequests,
  requestsRow,
  requestsSection,
  rowOf,
  showQuestion,
  toList,
} from './inboxPage.ts'
import { requestedShot } from './keptShots.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { globalScope, spaceRef, spaceScope, workItemRef } from './planningFixtures.ts'
import { installQuestions, question, routeField, send } from './questionBackend.ts'
import { ofPurpose } from './questionKindsPage.ts'
import { installStreamDouble } from './streamDouble.ts'
import { test } from './test.ts'

const id = (n: number) => `9999999${n}-9999-4999-8999-999999999999`
const SUMMARY = 'Drafts now survive a restart of the window, and the mark on the tab says so.'
const LONG_TITLE =
  'Keep the comments of a closed task beside its answers, wherever the reader has opened it from'

/** Three questions, the newest first, the first of which names a document. */
const questions = () =>
  [`Read \`${LINK}\` first.`, 'Where do the drafts live?', 'Who reads the report?'].map(
    (prompt, index) =>
      question({
        request_id: id(index + 1),
        prompt,
        title: LONG_TITLE,
        fields: [routeField],
        created_at: `2026-10-24T0${9 - index}:00:00Z`,
      }),
  )

const ADDRESS = serializePlatformRoute({ module_id: 'requests', scope: globalScope })
const BOARD = serializePlatformRoute({ module_id: 'planning', scope: spaceScope })

async function serve(page: Page, locale: 'en' | 'ru' = 'en') {
  await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
  await installBackend(page, {
    card: (read) => ({ ...read, summary: { done: SUMMARY, next: '' } }),
  })
  await installDocuments(page)
  await installStreamDouble(page)
  return installQuestions(page, questions())
}

const shownIn = (section: Locator) => section.locator('.request-card .request-prompt')
const option = (section: Locator, name: string) => section.getByRole('radio', { name, exact: true })
/** The question the page's address names. */
const named = (page: Page) =>
  String(parsePlatformRoute(new URL(page.url())).state?.question ?? '')
    .split('/')
    .at(-1)
const tabs = (page: Page) => page.getByRole('tablist', { name: 'Open tabs' })
const sectionTab = (page: Page) => tabs(page).getByRole('tab', { name: /^Needs my answer/u })
const sideways = (box: Locator) => box.evaluate((node) => node.scrollWidth - node.clientWidth)
/** Whether the page would ask before a reload or a closing window. */
const holdsReload = (page: Page) =>
  page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  })
const boxOf = async (part: Locator) => {
  const box = await part.boundingBox()
  if (!box) throw new Error('Not on screen')
  return { ...box, right: box.x + box.width, bottom: box.y + box.height }
}

for (const locale of ['en', 'ru'] as const) {
  test(`the list, the question, its task and its document stand side by side, in ${locale}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await serve(page, locale)
    await page.goto(BOARD)
    const section = await openRequests(page)
    const list = section.locator('.request-index').first()
    const card = section.locator('.request-card')
    const context = section.locator('.item-context')
    await expect(shownIn(section)).toContainText('docs/plan.md')
    await expect(context).toContainText(SUMMARY)
    await expect(context).toContainText('Frontend contract')

    const [rows, asked, task] = await Promise.all([list, card, context].map((part) => boxOf(part)))
    expect(asked.y).toBeLessThanOrEqual(200)
    expect(rows.right).toBeLessThanOrEqual(asked.x)
    expect(asked.right).toBeLessThanOrEqual(task.x)
    expect(await sideways(section)).toBe(0)
    await expectNoSilentClipping(page, `The section in ${locale}`)
    await requestedShot(page, `requests-section-1440-${locale}`)

    // Nothing stands over the rest of the screen: the board is a press away and comes back.
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.locator('.overlay-scrim')).toHaveCount(0)
    await section.locator('.request-prompt .rich-reference').click()
    const reader = page.locator('.document-block.is-target')
    await expect(reader).toBeFocused()
    await expect(card).toBeInViewport()
    await expect(reader).toBeInViewport()
    await requestedShot(page, `requests-section-document-${locale}`)
    // The document took the room of the list, which the way back brings in the question's place.
    await expect(list).toBeHidden()
    await toList(section).click()
    await expect(list).toBeVisible()
    await expect(card).toBeHidden()
    await expect(reader).toBeInViewport()
    expect(await sideways(section)).toBe(0)
  })
}

test('the address, Back, Forward and a refresh return to the same question', async ({
  browser,
  page,
}: {
  browser: Browser
  page: Page
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await serve(page)
  await page.goto(BOARD)
  const section = await firstOnShow(await openRequests(page))
  await expect.poll(() => named(page)).toBe(id(1))
  await rowOf(section, 'Where do the drafts live?').click()
  await expect(shownIn(section)).toHaveText('Where do the drafts live?')
  await expect.poll(() => named(page)).toBe(id(2))
  await inboxTab(section, 'news').click()
  await expect(section.locator('.request-card')).toBeHidden()

  await page.goBack()
  await expect(shownIn(section)).toHaveText('Where do the drafts live?')
  await page.goBack()
  await expect(shownIn(section)).toContainText('docs/plan.md')
  await page.goForward()
  await expect(shownIn(section)).toHaveText('Where do the drafts live?')
  const address = page.url()
  await page.reload()
  await expect(shownIn(section)).toHaveText('Where do the drafts live?')
  expect(page.url()).toBe(address)
  // Before the first question there was the board, which one more step reaches.
  await page.goBack()
  await page.goBack()
  await expect(page.locator('.work-item-board')).toBeVisible()

  const elsewhere = await browser.newPage()
  await elsewhere.setViewportSize({ width: 1440, height: 900 })
  await serve(elsewhere)
  await elsewhere.goto(address)
  await expect(shownIn(requestsSection(elsewhere))).toHaveText('Where do the drafts live?')
  await elsewhere.close()
})

/** The address of one question of the fixture's task. */
const addressOf = (request: string) =>
  serializePlatformRoute({
    module_id: 'requests',
    scope: globalScope,
    state: {
      question: [spaceRef.data_scope_id, spaceRef.space_key, workItemRef.reference, request].join(
        '/',
      ),
    },
  })

test('the address of a deleted question says so beside the list', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await serve(page)
  await page.goto(addressOf(id(9)))
  const section = requestsSection(page)
  await expect(section.locator('.request-reader').getByRole('status')).toHaveText(
    'This question is not in Valkama any more.',
  )
  await expect(section.locator('.request-row')).toHaveCount(3)
  await rowOf(section, 'Where do the drafts live?').click()
  await expect(shownIn(section)).toHaveText('Where do the drafts live?')
})

test('a pasted address of a question answered since shows how it ended', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const requests = await serve(page)
  requests.settle(id(3), {
    status: 'answered',
    answers: { route: 'move' },
    answered_by: 'user',
    by_person: true,
    resolved_at: '2026-10-20T10:05:00Z',
  })
  await page.goto(addressOf(id(3)))
  const section = requestsSection(page)
  await expect(shownIn(section)).toHaveText('Who reads the report?')
  await expect(section.locator('.request-state')).toContainText('You answered')
  await expect(section.locator('.request-index .request-row')).toHaveCount(2)
})

for (const [index, ends] of [
  [3, 'answered since'],
  [9, 'deleted'],
] as const) {
  test(`on a phone the way back from a question ${ends} takes focus to the list`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const requests = await serve(page)
    requests.settle(id(3), { status: 'answered', answers: { route: 'move' }, by_person: true })
    await page.goto(addressOf(id(index)))
    const section = requestsSection(page)
    await toList(section).press('Enter')
    await expect(section.locator('.request-row').first()).toBeFocused()
  })
}

test('Back after an answer goes past the question it answered', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await serve(page)
  await page.goto(BOARD)
  const section = await firstOnShow(await openRequests(page))
  await showQuestion(section, 'Where do the drafts live?')
  await option(section, 'Move them').check()
  await send(section).click()
  await expect(shownIn(section)).toHaveText('Who reads the report?')
  await page.goBack()
  await expect(shownIn(section)).toContainText('docs/plan.md')
  await page.goForward()
  await expect(shownIn(section)).toHaveText('Who reads the report?')
})

test('the acceptance of a task says its outcome once after a question about it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const requests = await serve(page)
  requests.entries.push(ofPurpose('review'))
  await page.goto(ADDRESS)
  const section = await firstOnShow(requestsSection(page))
  const beside = section.locator('[data-context-part]')
  await expect(beside).toHaveCount(2)
  await inboxTab(section, 'accept').click()
  const subject = section.locator('[data-kind-subject="review"]')
  await expect(subject).toBeVisible()
  // One step of the history puts the one straight in the place of the other.
  await page.goBack()
  await expect(beside).toHaveCount(2)
  await page.goForward()
  await expect(subject).toContainText(SUMMARY)
  await expect(section.getByText(SUMMARY).filter({ visible: true })).toHaveCount(1)
  await expect(beside).toHaveCount(0)
})

test('a draft outlives another question, another tab, a closed tab and a refresh', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const requests = await serve(page)
  await page.goto(BOARD)
  const section = await firstOnShow(await openRequests(page))
  await expect(sectionTab(page)).not.toContainText('Unsaved changes')
  expect(await holdsReload(page)).toBe(false)

  await option(section, 'Move them').check()
  await expect(sectionTab(page)).toContainText('Unsaved changes')
  expect(await holdsReload(page)).toBe(true)
  await expect(rowOf(section, 'docs/plan.md')).toContainText('Draft')

  await showQuestion(section, 'Who reads the report?')
  await expect(option(section, 'Move them')).not.toBeChecked()
  await showQuestion(section, 'docs/plan.md')
  await expect(option(section, 'Move them')).toBeChecked()

  await tabs(page).getByRole('tab').first().click()
  await expect(section).toBeHidden()
  await expect(page.locator('.work-item-board')).toBeVisible()
  await sectionTab(page).click()
  await expect(option(section, 'Move them')).toBeChecked()

  await page.getByRole('button', { name: 'Close Needs my answer', exact: true }).click()
  await expect(section).toHaveCount(0)
  await firstOnShow(await openRequests(page))
  await expect(option(section, 'Move them')).toBeChecked()

  page.once('dialog', (asked) => void asked.accept())
  await page.reload()
  await expect(option(section, 'Move them')).toBeChecked()
  await expect(sectionTab(page)).toContainText('Unsaved changes')
  await send(section).click()
  await expect.poll(() => requests.writes).toHaveLength(1)
  expect(requests.writes[0]?.body).toMatchObject({ id: id(1), answers: { route: 'move' } })
  await expect(sectionTab(page)).not.toContainText('Unsaved changes')
})

test('an answer brings the next question, and is corrected from the day’s answers', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const requests = await serve(page)
  await page.goto(ADDRESS)
  const section = await firstOnShow(requestsSection(page))
  await option(section, 'Keep the comments').check()
  await send(section).click()
  await expect(shownIn(section)).toHaveText('Where do the drafts live?')
  await expect(section.locator('.request-card')).toBeFocused()
  await expect.poll(() => named(page)).toBe(id(2))

  await page.reload()
  await section.getByRole('button', { name: /^Answered in the last day/u }).click()
  await rowOf(section, 'docs/plan.md').click()
  await expect(section.locator('.request-state')).toContainText('You answered')
  await section.getByRole('button', { name: 'Change answer', exact: true }).click()
  await option(section, 'Drop them').check()
  await section.getByRole('button', { name: 'Save change', exact: true }).click()
  await expect.poll(() => requests.writes.at(-1)?.action).toBe('change')
  // A changed answer stays on show, so that what came of it is read.
  await expect(section.locator('.request-option.is-chosen')).toContainText('Drop them')
})

for (const locale of ['en', 'ru'] as const) {
  test(`on a phone the list and the question stand in turn, whole, in ${locale}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await serve(page, locale)
    await page.goto(BOARD)
    await requestsRow(page).click()
    const section = requestsSection(page)
    const list = section.locator('.request-index').first()
    const card = section.locator('.request-card')
    await expect(list).toBeVisible()
    await expect(card).toBeHidden()
    expect(await sideways(section)).toBe(0)
    await expectNoSilentClipping(page, `The list at 390 in ${locale}`)
    await requestedShot(page, `requests-section-390-list-${locale}`)

    await rowOf(section, 'docs/plan.md').click()
    await expect(card).toBeVisible()
    await expect(list).toBeHidden()
    await expect(toList(section)).toBeInViewport({ ratio: 1 })
    expect(await sideways(section)).toBe(0)
    expect(await sideways(page.locator('html'))).toBe(0)
    await expectNoSilentClipping(page, `The question at 390 in ${locale}`)
    const [back, asked] = await Promise.all([toList(section), card].map((part) => boxOf(part)))
    expect(back.bottom).toBeLessThanOrEqual(asked.y)
    expect(asked.right).toBeLessThanOrEqual(390)
    await requestedShot(page, `requests-section-390-question-${locale}`)

    await page.goBack()
    await expect(list).toBeVisible()
    await page.goForward()
    await toList(section).click()
    await expect(list).toBeVisible()
    await expect(card).toBeHidden()
  })
}
