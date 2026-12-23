/**
 * An agent's name and the start of its session are one unit in an entry's head, read off the
 * built page in both languages from a phone's width to a laptop's: in a thread's roots, its
 * replies, a root still waiting for its reply and a question. The start ends the name's last
 * line where it fits beside the last word. The date shares that line or takes its own
 * line under the name. Beside the date the pair broke between its halves: at ru 390 in a reply
 * and a question, at ru 430 in a root, and at en 430 and 320 under a long name, the start
 * stood alone under the name.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { launchedSessionId } from './executionFixtures.ts'
import { requestedShot } from './keptShots.ts'
import { expectSessionWithName } from './metaLine.ts'
import { asked } from './questionBackend.ts'
import { openQuestion } from './questionPage.ts'
import { test } from './test.ts'
import { reply, root, talkedOn } from './threadFixtures.ts'

/** A session the server does not know, written whole as an agent sends it. */
const UNKNOWN = '019a2b3c-4d5e-7f00-8a9b-0c1d2e3f4a5b'
/** One the server knows, whose start is a link. */
const KNOWN = launchedSessionId
/** A long agent name, one hyphen in it, that fits a phone's line alone but not with a date. */
const LONG = 'retrospective-reviewer'
/** One whose last word leaves its session's start no room on the narrowest phone. */
const LONGER = 'retrospective-documentation'

/** The card's talk with a session behind every agent, a long name in a reply, a report and a
 *  root, and a root that still waits for its reply. Beside a root's two icons at 390 and a
 *  report's three at 430 the long name and its start are wider than the head's column, its
 *  last word and the start are not: the line breaks inside the name, and a start held by an
 *  ordinary space broke off under the whole name there. */
function talk() {
  const authors: Record<number, string> = {
    3: `worker-a (session ${UNKNOWN})`,
    5: `worker-a (session ${KNOWN})`,
    8: `worker-b (session ${UNKNOWN})`,
    9: `${LONGER} (session ${UNKNOWN})`,
    10: `${LONG} (session ${KNOWN})`,
  }
  const rows = talkedOn().map((row) =>
    row.id in authors ? { ...row, author: authors[row.id] } : row,
  )
  return [
    ...rows,
    root(11, 'A root with a reply from a session the server knows.', {
      author: `mira (session ${UNKNOWN})`,
    }),
    reply(12, 11, 'A reply under it.', { author: `worker-b (session ${KNOWN})` }),
    root(13, 'Does the import keep the order?', {
      author: `worker-b (session ${KNOWN})`,
      awaits_reply: true,
      answered: false,
    }),
    root(14, 'A root under a long name.', { author: `${LONG} (session ${KNOWN})` }),
  ]
}

const settle = (page: Page) =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  )

async function openHeads(page: Page, locale: 'en' | 'ru', width: number) {
  await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width, height: 900 })
  const opened = await openQuestion(page, [asked({ author: `worker-b (session ${UNKNOWN})` })])
  opened.backend.item.comments.push(...talk())
  await page.reload()
  const { drawer, card } = opened
  const thread = (text: string) => drawer.locator('.thread-entry').filter({ hasText: text })
  await expect(thread('Four replies below').locator('.reply')).toHaveCount(2)
  await expect(thread('Does the import keep').locator('.meta-after')).toBeVisible()
  await expect(card.locator('.request-meta')).toBeVisible()
  await expect(drawer).toHaveCSS('transform', 'none')
  await page.evaluate(() => document.fonts.ready)
  await page.mouse.move(0, 0)
  await settle(page)
  return { card, drawer, thread }
}

for (const locale of ['en', 'ru'] as const)
  for (const width of [320, 390, 430, 560, 720, 1280]) {
    const at = `${locale} at ${width}`

    // At 320 the reply's copy button leaves too little room for “documentation” and the start.
    const longReplyStart = width === 320 ? 'own line' : 'after the name'

    test(`${at}: a session follows its author's last word where it fits, then the date`, async ({
      page,
    }) => {
      const { card, drawer, thread } = await openHeads(page, locale, width)
      const named = [
        ['the question', card.locator('.request-meta')],
        ['a root', thread('Four replies below').locator('.thread-meta')],
        ['a short reply', thread('Four replies below').locator('.reply-meta').first()],
        [
          'a long reply',
          thread('Four replies below').locator('.reply-meta').last(),
          longReplyStart,
        ],
        ['a root over a person', thread('Should the second report').locator('.thread-meta')],
        ['a known reply', thread('A root with a reply').locator('.reply-meta')],
        ['a waiting root', thread('Does the import keep').locator('.thread-meta')],
      ] as const
      const places: string[] = []
      for (const [name, head, expectedStart = 'after the name'] of named) {
        const where = `${at}, ${name}`
        await expect(head.locator('.meta-session'), where).toBeVisible()
        const placed = await expectSessionWithName(head, where)
        expect.soft(placed.start, where).toBe(expectedStart)
        places.push(`${name}: start ${placed.start}, date on ${placed.date}`)
      }
      // Every other head with a session on the card holds the same, whatever its entry; a start
      // under its name only where the head's column is narrower than the two.
      const heads = drawer
        .locator('.meta-line')
        .filter({ has: page.locator('.meta-session'), visible: true })
      expect(await heads.count(), at).toBeGreaterThanOrEqual(named.length)
      for (const head of await heads.all()) {
        const where = `${at}, ${await head.textContent()}`
        await expectSessionWithName(head, where)
      }
      test.info().annotations.push({ type: 'places', description: places.join('; ') })
      await thread('Four replies below').evaluate((node) => node.scrollIntoView({ block: 'start' }))
      await requestedShot(page, `thread-${locale}-${width}`)
      await thread('Does the import keep').evaluate((node) =>
        node.scrollIntoView({ block: 'start' }),
      )
      await requestedShot(page, `waiting-${locale}-${width}`)
      await card.evaluate((node) => node.scrollIntoView({ block: 'start' }))
      await requestedShot(page, `question-${locale}-${width}`)
    })
  }

// The top navigation leaves all 760px to the card tab. Even the longest name
// and session have room beside the date in both languages.
for (const locale of ['en', 'ru'] as const)
  test(`${locale} with a 760px card: every date stays on the line of its name and session`, async ({
    page,
  }) => {
    const { drawer } = await openHeads(page, locale, 760)
    await expect(drawer).toHaveCSS('width', '760px')
    const heads = drawer
      .locator('.meta-line')
      .filter({ has: page.locator('.meta-session'), visible: true })
    expect(await heads.count()).toBeGreaterThanOrEqual(7)
    for (const head of await heads.all()) {
      const where = `${locale} at 760, ${await head.textContent()}`
      expect(await expectSessionWithName(head, where), where).toEqual({
        date: 'its line',
        start: 'after the name',
      })
    }
  })
