import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { expectStripOnColumn } from './confirmStrip.ts'
import { workspaceConversation } from './conversationReading.ts'
import { openCard } from './editorPage.ts'
import { launchedSessionId } from './executionFixtures.ts'
import { frames } from './frames.ts'
import { requestedShot } from './keptShots.ts'
import { sessionHead } from './metaLine.ts'
import { workItemRef } from './planningFixtures.ts'
import { asked } from './questionBackend.ts'
import { openQuestion } from './questionPage.ts'
import { test } from './test.ts'
import { root, talkedOn } from './threadFixtures.ts'

const WORDS = {
  en: { reply: 'Reply' },
  ru: { reply: 'Ответить' },
} as const
type Locale = keyof typeof WORDS

/** An agent's session as Claude and Codex write it: a UUID of 36 characters. */
const SESSION = '019a2b3c-4d5e-7f00-8a9b-0c1d2e3f4a5b'
/** What every surface prints of a session: its first two groups. */
const START = '019a2b3c-4d5e'
/** A known session used in tests of the author control. */
const KNOWN = launchedSessionId
const KNOWN_START = '11111111-2222'

async function setUp(page: Page, locale: Locale, width: number) {
  await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width, height: 900 })
}

/**
 * The card's talk with each agent's session written whole, as an agent sends it: a root's one
 * the server does not know, a reply's one it does.
 */
function talkedWith(linkReplies: boolean) {
  return talkedOn().map((row) => ({
    ...row,
    author: row.author.replace(
      /\(session [^)]+\)/u,
      `(session ${row.reply_to === null ? SESSION : KNOWN})`,
    ),
    ...(linkReplies && row.reply_to !== null
      ? { author_session: { session_id: KNOWN, client: 'claude' } }
      : {}),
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
 * The card's talk, a question over it and the heads to read: a thread's root, its two replies
 * shown and the question, each from an agent, and a person's reply, which names no session.
 */
async function openHeads(page: Page, locale: Locale, width: number, linkReplies = false) {
  await setUp(page, locale, width)
  const opened = await openQuestion(page, [asked({ author: `worker-b (session ${SESSION})` })])
  opened.backend.item.comments.push(...talkedWith(linkReplies))
  await page.reload()
  const { drawer, card } = opened
  const thread = drawer.locator('.thread-entry').filter({ hasText: 'Four replies below' })
  const person = drawer.locator('.thread-entry').filter({ hasText: 'Should the second report' })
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
      { head: thread.locator('.thread-meta'), whole: SESSION, start: START, link: null },
      ...replies.map((head) => ({ head, whole: KNOWN, start: KNOWN_START, link: null })),
      { head: card.locator('.request-meta'), whole: SESSION, start: START, link: null },
    ],
    person: person.locator('.reply-meta'),
  }
}

for (const locale of ['en', 'ru'] as const)
  for (const width of [1280, 390, 320]) {
    const at = `${locale} at ${width}`

    // A whole id is 36 characters, 274px in the metadata font, and a head's column on a phone is
    // 147–265px: it broke inside itself on two lines of its own under the name. Every surface
    // prints the start of a session, the whole of it in a tooltip, and a link where the server
    // knows the session, as an id in prose is.
    test(`${at}: an entry's head prints the start of its session whole on one line, the whole id behind it`, async ({
      page,
    }) => {
      const { card, heads } = await openHeads(page, locale, width)
      const mono = await page.evaluate(() => {
        const probe = document.body.appendChild(document.createElement('i'))
        probe.style.fontFamily = 'var(--font-family-mono)'
        const family = getComputedStyle(probe).fontFamily
        probe.remove()
        return family
      })
      await requestedShot(page, `session-head-${locale}-${width}`)
      expect(heads).toHaveLength(4)
      for (const { head, whole, start, link } of heads) {
        const drawn = await sessionHead(head)
        const label = `${at}: ${await head.textContent()}`
        expect(drawn.overflow, `${label}: past the head`).toBeLessThanOrEqual(0)
        expect(drawn.drawn, label).toBe(start)
        expect(drawn.lines, `${label}: the start's lines`).toBe(1)
        expect(drawn.inside, `${label}: inside the head`).toBe(true)
        expect(drawn.font, label).toBe(mono)
        expect(drawn.title, `${label}: the tooltip`).toBe(whole)
        // An author string alone does not establish a session identity.
        expect(drawn.link, `${label}: the link to the session`).toEqual(link)
      }
      await card.evaluate((node) => node.scrollIntoView({ block: 'start' }))
      await page.mouse.move(0, 0)
      await requestedShot(page, `session-question-${locale}-${width}`)
    })

    // The id is set in the metadata font, whose ascent the browser rounds to 12px at 13px
    // against the interface font's 13: a line holding it stood 17.9px against 16.9px.
    test(`${at}: a head's line with a session stands as tall as one without`, async ({ page }) => {
      const { heads, person } = await openHeads(page, locale, width)
      const without = await sessionHead(person.first())
      expect(without.drawn, 'a person names no session').toBe('')
      for (const { head } of heads) {
        const drawn = await sessionHead(head)
        expect(
          Math.abs(drawn.lineHeight - without.lineHeight),
          `${at}: ${await head.textContent()}: ${drawn.lineHeight}px against ${without.lineHeight}px`,
        ).toBeLessThanOrEqual(0.1)
      }
    })
  }

test('a click on a reply with structured author identity opens its session', async ({ page }) => {
  const { thread } = await openHeads(page, 'en', 1280, true)
  const links = thread.locator('.reply-meta').getByRole('button', { name: KNOWN_START })
  await expect(links).toHaveCount(2)
  const ink = await links.first().evaluate((node) => getComputedStyle(node).color)
  for (const link of await links.all()) {
    await expect(link).toHaveCSS('color', ink)
    await expect(link).toHaveCSS('text-decoration-line', 'underline')
    await link.press('Enter')
    await expect(
      workspaceConversation(page, 'Session transcript').locator('.session-copy'),
    ).toHaveAttribute('aria-description', new RegExp(KNOWN))
    await page.getByRole('tab', { name: workItemRef.reference }).click()
    await expect(thread).toBeVisible()
  }
  await links.first().click()
  const reader = workspaceConversation(page, 'Session transcript')
  await expect(reader.locator('.session-copy')).toHaveAttribute(
    'aria-description',
    new RegExp(KNOWN),
  )
  await reader.getByRole('button', { name: 'Session details', exact: true }).click()
  await expect(page.getByRole('dialog').filter({ hasText: KNOWN })).toBeVisible()
})

// A touch device exercises the finger's tap.
test.describe('under a finger', () => {
  test.use({ hasTouch: true })

  for (const locale of ['en', 'ru'] as const)
    test(`${locale} at 390: a tap on a known session's start opens it, which says its whole id`, async ({
      page,
    }) => {
      const { thread } = await openHeads(page, locale, 390, true)
      await thread.locator('.reply-meta').first().getByRole('button', { name: KNOWN_START }).tap()
      const reader = workspaceConversation(
        page,
        locale === 'en' ? 'Session transcript' : 'Переписка сессии',
      )
      await expect(reader.locator('.session-copy')).toHaveAttribute(
        'aria-description',
        new RegExp(KNOWN),
      )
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
  const event = thread.getByRole('button', { name: 'Linked history event #71' })
  await expect(thread.getByText('Waiting for notes', { exact: false }).first()).toBeVisible()
  await event.press('Enter')
  const detail = thread.getByText('deferred: until 3 comments: Waiting for notes', { exact: true })
  await expect(detail).toBeVisible()
  await event.press('Space')
  await expect(detail).toBeHidden()
  await expect(event).toBeFocused()
})
