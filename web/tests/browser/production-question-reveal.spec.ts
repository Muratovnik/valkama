/**
 * An address that asks for a card's waiting question: a click on a Windows notification,
 * whichever way it reaches the page. The question stands in view under what the card keeps
 * over its top with the keyboard at its first field, as the mark in the head brings it; the
 * order leaves the address and is spent, and an address that does not ask moves nothing.
 */
import { expect } from '@playwright/test'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { asRoot } from '../support/threads.ts'
import { openRequests } from './inboxPage.ts'
import { identity, now, spaceScope } from './planningFixtures.ts'
import { asked, QUESTION_ID } from './questionBackend.ts'
import {
  afterPaint,
  answerLater,
  asDesktop,
  ASKED,
  askingRoute,
  cardOf,
  cardRoute,
  expectBroughtToQuestion,
  expectLeftAtItsTop,
  goTo,
  installLongCard,
  OTHER,
  scrolled,
  scrollerOf,
  toastAddress,
} from './questionRevealPage.ts'
import { test } from './test.ts'
import { cardTabClose, visibleCard as drawerOf } from './workspacePage.ts'

for (const [width, height] of [
  [1280, 720],
  [390, 844],
] as const) {
  test(`an address that asks brings the question from below the first screen, at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height })
    await installLongCard(page, [asked()])
    await page.goto(askingRoute(ASKED))
    await expectBroughtToQuestion(page)
    // The order is out of the address, and no part of it reads as a dropped query.
    await expect(page).toHaveURL(cardRoute(ASKED))
    await expect(page.getByText('Part of the address', { exact: false })).toHaveCount(0)
    // A refresh keeps the reader's place, so they leave the question first: asked again, it
    // would come back into view.
    await goTo(page)
    await page.reload()
    await expect(page).toHaveURL(cardRoute(ASKED))
    await expectLeftAtItsTop(page)
    // An address that asks anew wins over the place this window kept.
    await goTo(page, 100)
    await page.goto(askingRoute(ASKED))
    await expectBroughtToQuestion(page)
  })
}

test('the short address means the same in a browser, and Back does not ask again', async ({
  page,
}) => {
  await installLongCard(page, [asked()])
  await page.goto(toastAddress(ASKED))
  await expectBroughtToQuestion(page)
  await expect(page).toHaveURL(cardRoute(ASKED))

  await cardTabClose(page).click()
  await expect(cardOf(page)).toHaveCount(0)
  await page.goBack()
  await expect(page).toHaveURL(cardRoute(ASKED))
  await expectLeftAtItsTop(page)
})

test('an address that does not ask moves nothing', async ({ page }) => {
  await installLongCard(page, [asked()])
  await page.goto(cardRoute(ASKED))
  await expectLeftAtItsTop(page)
  await page.goto(`/open/${ASKED}?in=browser`)
  await expect(page).toHaveURL(cardRoute(ASKED))
  await expectLeftAtItsTop(page)
  await page.goto(`/open/${ASKED}?in=browser&reveal=other`)
  await expect(page).toHaveURL(cardRoute(ASKED))
  await expectLeftAtItsTop(page)
})

test('a row of the board opens the card at its top, after a toast has been followed', async ({
  page,
}) => {
  await installLongCard(page, [asked()])
  await page.goto(askingRoute(ASKED))
  await expectBroughtToQuestion(page)
  await cardTabClose(page).click()
  await expect(cardOf(page)).toHaveCount(0)
  await page.locator(`.work-item-column .work-item-tile`).filter({ hasText: ASKED }).first().click()
  await expectLeftAtItsTop(page)
})

test.describe('a page that is up', () => {
  test('with the card closed, the toast opens it at the question without reloading', async ({
    page,
  }) => {
    const app = await asDesktop(page)
    await installLongCard(page, [asked()])
    await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
    await expect(page.locator('.work-item-tile').first()).toBeVisible()
    await app.handOver(toastAddress(ASKED))
    await expectBroughtToQuestion(page)
    await expect(page).toHaveURL(cardRoute(ASKED))
    expect(app.documents).toHaveLength(1)
  })

  test('with another card open, the toast moves to this one and to its question', async ({
    page,
  }) => {
    const app = await asDesktop(page)
    await installLongCard(page, [asked()])
    await page.goto(cardRoute(OTHER))
    await expect(drawerOf(page).locator('.head-reference')).toHaveText(OTHER)
    await app.handOver(toastAddress(ASKED))
    await expect(drawerOf(page).locator('.head-reference')).toHaveText(ASKED)
    await expectBroughtToQuestion(page)
    expect(app.documents).toHaveLength(1)
  })

  test('with this card open, the toast goes to the question though the address stays', async ({
    page,
  }) => {
    const app = await asDesktop(page)
    await installLongCard(page, [asked()])
    await page.goto(cardRoute(ASKED))
    await expectLeftAtItsTop(page)

    await app.handOver(toastAddress(ASKED))
    await expectBroughtToQuestion(page)
    await expect(page).toHaveURL(cardRoute(ASKED))

    // And every time: the reader went away from it and another toast came.
    await scrollerOf(page).evaluate((element) => element.scrollTo({ top: 0 }))
    await drawerOf(page).getByRole('button', { name: 'More', exact: true }).focus()
    await app.handOver(askingRoute(ASKED))
    await expectBroughtToQuestion(page)
    await expect(page).toHaveURL(cardRoute(ASKED))
    expect(app.documents).toHaveLength(1)
  })

  test('a dialog over the card closes before the toast goes to the question', async ({ page }) => {
    const app = await asDesktop(page)
    await installLongCard(page, [asked()])
    await page.goto(cardRoute(ASKED))
    await expectLeftAtItsTop(page)
    await drawerOf(page).getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Move to goal or stage', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Move to goal or stage' })
    await expect(dialog).toBeVisible()

    await app.handOver(toastAddress(ASKED))
    await expect(dialog).toHaveCount(0)
    await expectBroughtToQuestion(page)
  })

  test('a refused read of the questions is asked again, and the toast still lands', async ({
    page,
  }) => {
    const app = await asDesktop(page)
    await installLongCard(page, [asked()])
    await page.goto(cardRoute(ASKED))
    await expectLeftAtItsTop(page)
    // A listener starting again: the first read after the click is refused, the next one answers.
    let refused = 0
    await page.route(
      (url) =>
        url.pathname === '/api/modules/planning/requests' &&
        url.searchParams.get('reference') === ASKED,
      (route) => {
        refused += 1
        return route.fulfill({ status: 503, json: { error: { code: 'busy', message: 'busy' } } })
      },
      { times: 1 },
    )

    await app.handOver(toastAddress(ASKED))
    await expect.poll(() => refused).toBe(1)
    await expectBroughtToQuestion(page)
  })

  test('with another section chosen, the toast comes back to the discussion', async ({ page }) => {
    const app = await asDesktop(page)
    await installLongCard(page, [asked()])
    await page.goto(cardRoute(ASKED))
    const relations = drawerOf(page).getByRole('tab', { name: 'Relations', exact: true })
    await relations.click()
    await expect(cardOf(page)).toBeHidden()
    await app.handOver(toastAddress(ASKED))
    await expectBroughtToQuestion(page)
    await expect(relations).toHaveAttribute('aria-selected', 'false')
  })

  test('with the questions on show, the toast opens the card at the question', async ({ page }) => {
    const app = await asDesktop(page)
    await installLongCard(page, [asked()])
    await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
    const section = await openRequests(page)
    await expect(section).toBeVisible()
    await app.handOver(toastAddress(ASKED))
    await expect(section).toHaveCount(0)
    await expectBroughtToQuestion(page)
  })

  test('a toast reveals the question in its own tab and leaves the other draft until close', async ({
    page,
  }) => {
    const app = await asDesktop(page)
    await installLongCard(page, [asked()])
    await page.goto(cardRoute(OTHER))
    const comment = drawerOf(page).getByRole('textbox', { name: 'Comment', exact: true })
    await comment.fill('Half a thought')
    await app.handOver(toastAddress(ASKED))
    await expect(drawerOf(page).locator('.head-reference')).toHaveText(ASKED)
    await expectBroughtToQuestion(page)

    await app.handOver(cardRoute(OTHER))
    await expect(drawerOf(page).locator('.head-reference')).toHaveText(OTHER)
    await expect(comment).toHaveValue('Half a thought')
    const close = page.getByRole('button', { name: `Close ${OTHER} · ` })
    await close.click()
    await expect(page.getByText('Unsaved changes will be lost: comment')).toBeVisible()
    await page.getByRole('button', { name: 'Keep editing', exact: true }).click()
    await expect(comment).toHaveValue('Half a thought')
    await close.click()
    await page.getByRole('button', { name: 'Discard', exact: true }).click()
    await expect(close).toHaveCount(0)
    await app.handOver(cardRoute(OTHER))
    await expect(drawerOf(page).locator('.head-reference')).toHaveText(OTHER)
    await expect(comment).toHaveValue('')
    await app.handOver(toastAddress(ASKED))
    await expect(drawerOf(page).locator('.head-reference')).toHaveText(ASKED)
    await expectBroughtToQuestion(page)
  })
})

test('a retired filter in session storage hides neither existing comments nor a question link', async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem('valkama-thread-filter', 'unresolved'))
  const { backend } = await installLongCard(page, [asked()])
  backend.item.comments = [
    {
      id: 1,
      kind: 'comment',
      author: 'codex',
      at: now,
      ...asRoot,
      report: null,
      body: 'Settled long ago.',
    },
    { id: 2, kind: 'comment', author: 'codex', at: now, ...asRoot, report: null, body: 'Open.' },
  ]
  await page.goto(askingRoute(ASKED))
  await expect(drawerOf(page).getByRole('radio', { name: /^Unresolved/u })).toHaveCount(0)
  await expect(drawerOf(page).getByText('Settled long ago.')).toBeVisible()
  await expectBroughtToQuestion(page)
})

test('while the card is still loading the order waits, and lands once all of it is there', async ({
  page,
}) => {
  await installLongCard(page, [asked()])
  const chain = answerLater()
  const questions = answerLater()
  await page.route('**/api/planning/work-item/chain**', async (route) => {
    await chain.promise
    return route.fallback()
  })
  await page.route('**/api/modules/planning/requests**', async (route) => {
    await questions.promise
    return route.fallback()
  })

  await page.goto(askingRoute(ASKED))
  await expect(drawerOf(page).locator('.head-reference')).toHaveText(ASKED)
  // The order has left the address before anything it depends on has answered.
  await expect(page).toHaveURL(cardRoute(ASKED))
  questions.resolve?.()
  await expect(cardOf(page)).toBeAttached()
  await afterPaint(page)
  expect(await scrolled(page)).toBe(0)

  chain.resolve?.()
  await expectBroughtToQuestion(page)
})

test('notifications for the same card focus their own questions, including a second click in the desktop', async ({
  page,
}) => {
  const app = await asDesktop(page)
  const older = asked({
    request_id: identity(301),
    prompt: 'Older choice',
    created_at: '2026-10-01T01:00:00Z',
  })
  const newer = asked({
    request_id: identity(302),
    prompt: 'Newer choice',
    created_at: '2026-10-01T02:00:00Z',
  })
  await installLongCard(page, [newer, older])
  const link = (entry: InputRequestEntry) =>
    `${toastAddress(ASKED)}&request_id=${entry.request.request_id}`
  await page.goto(link(older))
  const option = (text: string) => cardOf(page).filter({ hasText: text }).getByRole('radio').first()
  await expect(option('Older choice')).toBeFocused()
  await expect(page).toHaveURL(cardRoute(ASKED))
  const count = app.documents.length
  await app.handOver(link(newer))
  await expect(option('Newer choice')).toBeFocused()
  await app.handOver(link(older))
  await expect(option('Older choice')).toBeFocused()
  expect(app.documents).toHaveLength(count)
})

test('an exact question that has closed never redirects the reader to a different pending one', async ({
  page,
}) => {
  await installLongCard(page, [
    asked(),
    asked({ request_id: identity(302), status: 'answered', answers: { route: 'keep' } }),
  ])
  await page.goto(`${toastAddress(ASKED)}&request_id=${identity(302)}`)
  await expect(page).toHaveURL(cardRoute(ASKED))
  await expect(cardOf(page)).toHaveCount(2)
  await afterPaint(page)
  expect(await scrolled(page)).toBe(0)
  await expect(cardOf(page).getByRole('radio').first()).not.toBeFocused()
})

test.describe('a question that no longer waits', () => {
  const ended = [
    ['answered', { status: 'answered', answers: { route: 'keep' } }],
    ['declined', { status: 'declined', resolved_at: now }],
    ['expired', { status: 'expired', resolved_at: now }],
  ] as const

  for (const [name, change] of ended) {
    test(`${name} before the click: the card simply opens at its top`, async ({ page }) => {
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      await installLongCard(page, [asked(change)])
      await page.goto(askingRoute(ASKED))
      await expect(page).toHaveURL(cardRoute(ASKED))
      await expectLeftAtItsTop(page)
      await expect(drawerOf(page).getByRole('alert')).toHaveCount(0)
      expect(errors).toEqual([])
    })
  }

  test('answered elsewhere while the task stood open: nothing moves, not even for a frame', async ({
    page,
  }) => {
    const app = await asDesktop(page)
    const { requests } = await installLongCard(page, [asked()])
    await page.goto(cardRoute(ASKED))
    await expectLeftAtItsTop(page)
    const relations = drawerOf(page).getByRole('tab', { name: 'Relations', exact: true })
    await relations.click()
    await scrollerOf(page).evaluate((element) => {
      const seen = window as unknown as { scrolledAtAll?: boolean }
      element.addEventListener('scroll', () => (seen.scrolledAtAll = true))
    })

    // The card still believes it waits: only a read can tell, and the order asks first.
    requests.settle(QUESTION_ID, { status: 'answered', answers: { route: 'keep' } })
    const reads = requests.reads.length
    await app.handOver(toastAddress(ASKED))
    await expect.poll(() => requests.reads.length).toBeGreaterThan(reads)
    await afterPaint(page)
    await expect(relations).toHaveAttribute('aria-selected', 'true')
    expect(
      await page.evaluate(
        () => (window as unknown as { scrolledAtAll?: boolean }).scrolledAtAll === true,
      ),
    ).toBe(false)
  })
})
