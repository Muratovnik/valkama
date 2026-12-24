import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { namedSession } from '../support/sessionNames.ts'
import { expectStripOnColumn } from './confirmStrip.ts'
import { workspaceConversation } from './conversationReading.ts'
import { openCard } from './editorPage.ts'
import { launchedSessionId } from './executionFixtures.ts'
import { frames } from './frames.ts'
import { requestedShot } from './keptShots.ts'
import { workItemRef } from './planningFixtures.ts'
import { asked } from './questionBackend.ts'
import { openQuestion } from './questionPage.ts'
import { serveSessionNames } from './sessionNamesRoute.ts'
import { test } from './test.ts'
import { expectUnitHeld } from './textLines.ts'
import { root, talkedOn } from './threadFixtures.ts'

const WORDS = {
  en: { reply: 'Reply' },
  ru: { reply: 'Ответить' },
} as const
type Locale = keyof typeof WORDS

/** An agent's session as Claude and Codex write it: a UUID of 36 characters. */
const SESSION = '019a2b3c-4d5e-7f00-8a9b-0c1d2e3f4a5b'
/** A known session used in tests of the author control. */
const KNOWN = launchedSessionId
const TITLE = 'Export report'

async function setUp(page: Page, locale: Locale, width: number) {
  await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width, height: 900 })
}

/**
 * The card's talk with each agent's session written whole, as an agent sends it: a root's one
 * the server does not know, a reply's one it does, and confirms as the reply's author.
 */
function talkedWith() {
  return talkedOn().map((row) => ({
    ...row,
    author: row.author.replace(
      /\(session [^)]+\)/u,
      `(session ${row.reply_to === null ? SESSION : KNOWN})`,
    ),
    ...(row.reply_to === null ? {} : { author_session: { session_id: KNOWN, client: 'claude' } }),
  }))
}

async function openThread(page: Page, locale: Locale, width: number) {
  await setUp(page, locale, width)
  const opened = await openCard(page)
  opened.backend.item.comments.push(...talkedOn())
  await page.reload()
  const thread = opened.drawer
    .locator('.thread-entry')
    .filter({ hasText: 'Should the second report' })
  await expect(thread).toBeVisible()
  await expect(opened.drawer).toHaveCSS('transform', 'none')
  return { ...opened, thread }
}

for (const locale of ['en', 'ru'] as const)
  for (const width of [1280, 390]) {
    const at = `${locale} at ${width}`

    test(`${at}: the asking before a reply is dropped stands on the column, its buttons at its end`, async ({
      page,
    }) => {
      const { thread } = await openThread(page, locale, width)
      await thread.getByRole('button', { name: WORDS[locale].reply, exact: true }).first().click()
      await page.keyboard.insertText('Words to keep')
      await page.keyboard.press('Escape')
      const form = thread.locator('form.reply-composer')
      await expect(form.locator('.confirm-strip')).toBeVisible()
      await expectStripOnColumn(form.locator('.confirm-strip'), form, `${at} reply`)
    })
  }

/**
 * The card's talk, a question over it and the heads to read, each from an agent: a thread's root,
 * its two replies shown and the question, with the name each goes by and whether it opens.
 */
async function openHeads(page: Page, locale: Locale, width: number) {
  await setUp(page, locale, width)
  const opened = await openQuestion(
    page,
    [asked({ author: `worker-b (session ${SESSION})` })],
    () => serveSessionNames(page, [namedSession(KNOWN, { title: TITLE })]),
  )
  opened.backend.item.comments.push(...talkedWith())
  await page.reload()
  const { drawer, card } = opened
  const thread = drawer.locator('.thread-entry').filter({ hasText: 'Four replies below' })
  await expect(thread.locator('.reply')).toHaveCount(2)
  await expect(card.locator('.request-meta')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  await thread.evaluate((node) => node.scrollIntoView({ block: 'start' }))
  await page.mouse.move(0, 0)
  await frames(page.locator(':root'))
  const replies = await thread.locator('.reply-meta').all()
  return {
    card,
    thread,
    heads: [
      { head: thread.locator('.thread-meta'), name: 'worker-a', opens: 0 },
      ...replies.map((head) => ({ head, name: TITLE, opens: 1 })),
      { head: card.locator('.request-meta'), name: 'worker-b', opens: 0 },
    ],
  }
}

for (const locale of ['en', 'ru'] as const)
  for (const width of [1280, 390, 320]) {
    const at = `${locale} at ${width}`

    // The id a record was signed with is no name: a head says the conversation's title, or what
    // the agent signed with where the server knows no such session, which nothing opens then.
    test(`${at}: an entry's head names its author by the conversation, and prints no id`, async ({
      page,
    }) => {
      const { card, heads } = await openHeads(page, locale, width)
      await requestedShot(page, `session-head-${locale}-${width}`)
      expect(heads).toHaveLength(4)
      for (const [index, { head, name, opens }] of heads.entries()) {
        await expect(head.locator('.meta-who')).toHaveText(name)
        await expect(head.getByRole('button', { name })).toHaveCount(opens)
        expect(await head.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
        await expectUnitHeld(head, `${at}: head ${index}`)
      }
      await card.evaluate((node) => node.scrollIntoView({ block: 'start' }))
      await page.mouse.move(0, 0)
      await requestedShot(page, `session-question-${locale}-${width}`)
    })
  }

test('a click on a reply with structured author identity opens its session', async ({ page }) => {
  const { thread } = await openHeads(page, 'en', 1280)
  const links = thread.locator('.reply-meta').getByRole('button', { name: TITLE })
  await expect(links).toHaveCount(2)
  const ink = await links.first().evaluate((node) => getComputedStyle(node).color)
  for (const link of await links.all()) {
    await expect(link).toHaveCSS('color', ink)
    await expect(link).toHaveCSS('text-decoration-line', 'underline')
    await link.press('Enter')
    await expect(
      workspaceConversation(page, 'Session transcript').locator('.session-copy'),
    ).toHaveAttribute('aria-description', KNOWN)
    await page.getByRole('tab', { name: workItemRef.reference }).click()
    await expect(thread).toBeVisible()
  }
  await links.first().click()
  const reader = workspaceConversation(page, 'Session transcript')
  await expect(reader.locator('.session-copy')).toHaveAttribute('aria-description', KNOWN)
  await reader.getByRole('button', { name: 'Session details', exact: true }).click()
  await expect(page.getByRole('dialog').filter({ hasText: KNOWN })).toBeVisible()
})

// A touch device exercises the finger's tap.
test.describe('under a finger', () => {
  test.use({ hasTouch: true })

  for (const locale of ['en', 'ru'] as const)
    test(`${locale} at 390: a tap on a known session's name opens it, which says its whole id`, async ({
      page,
    }) => {
      const { thread } = await openHeads(page, locale, 390)
      await thread.locator('.reply-meta').first().getByRole('button', { name: TITLE }).tap()
      const reader = workspaceConversation(
        page,
        locale === 'en' ? 'Session transcript' : 'Переписка сессии',
      )
      await expect(reader.locator('.session-copy')).toHaveAttribute('aria-description', KNOWN)
      await reader
        .getByRole('button', {
          name: locale === 'en' ? 'Session details' : 'Сведения о сессии',
          exact: true,
        })
        .tap()
      await expect(page.getByRole('dialog').filter({ hasText: KNOWN })).toBeVisible()
    })
})

test('the exact change opens beside the comment without leaving its thread', async ({ page }) => {
  const opened = await openCard(page)
  opened.backend.item.comments.push(root(40, 'Who wrote this?'))
  opened.backend.item.events.push({
    action: 'transitioned',
    detail: 'deferred: until 3 comments: Waiting for notes',
    at: '2026-10-24T12:00:00Z',
    author: 'worker',
    identity: { state: 'unconfirmed', source: null, session_id: null, agent_id: null },
    related: { comment_id: 40, event_id: 71 },
  })
  await page.reload()
  const thread = opened.drawer.getByRole('article').filter({ hasText: 'Who wrote this?' })
  const event = thread.getByRole('button', { name: 'State changed to “Deferred” · #71' })
  await expect(event).toBeVisible()
  await event.press('Enter')
  const detail = thread.getByText('until 3 new comments — Waiting for notes', { exact: true })
  await expect(detail).toBeVisible()
  await event.press('Space')
  await expect(detail).toBeHidden()
  await expect(event).toBeFocused()
})
