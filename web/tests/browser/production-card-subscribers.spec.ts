/**
 * The sessions that follow an item without holding it, in the built application's card: one
 * row under the holder's, named in the column and the quiet ink of the head's other names, each
 * session by the name its conversation goes by, as the card prints a holder. The names start on the column the head's other values
 * start on, a name moves to the next line whole rather than breaking inside itself, one wider
 * than the line wraps between its words and is read whole, and nothing draws a plate or an edge
 * around the words. A card nobody follows, or only its holder, has no such row.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import type { NamedSession } from '@/shared/api/sessionNamesApi.ts'

import { namedSession } from '../support/sessionNames.ts'
import { installBackend } from './backend.ts'
import { frames } from './frames.ts'
import { IN_VSCODE, openPlanFor, shortHolderCard } from './openSessionFixtures.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'
import { test } from './test.ts'

const CARD = serializePlatformRoute({
  module_id: 'planning',
  scope: spaceScope,
  entity: planningWorkItemEntity(workItemRef),
})

const LABEL = { en: 'Subscribed', ru: 'Подписаны' } as const
const ONE = '019a3c2e-5b7d-7c11-9e0f-2f4b6d8a1c3e'
const since = '2026-08-13T08:00:00Z'

/**
 * A session as the card's read lists it. `label` is written out as the server writes it, from
 * the channel that proved the session, so a test never derives it from the client's name.
 */
const follower = (
  session: string,
  label: string,
  client: string | null = 'codex',
  agent: string | null = null,
) => ({ session, client, agent, label, since })
const ONE_LABEL = `codex (session ${ONE})`
const SHORT = follower('a1b2c3', 'cli (session a1b2c3)', 'cli')

/**
 * Claude Code subagents have 16 hex digits in their agent IDs.
 */
const CLAUDE = Array.from({ length: 2 }, (_, index) => {
  const session = `0f1e2d3c-4b5a-4968-8778-${String(index).padStart(12, '0')}`
  const agent = `a7f3c19e0b2d4e5${index}`
  return follower(session, `claude agent ${agent} (session ${session})`, 'claude-code', agent)
})
/** A Codex subagent, whose agent id is a whole UUID. */
const CODEX_ID = '019a3c2e-6c8e-7d22-8f1a-3b5c7d9e2f4a'
const CODEX_AGENT = follower(ONE, `codex agent ${CODEX_ID} (session ${ONE})`, 'codex', CODEX_ID)

/** What each conversation goes by; the one of `SHORT` is not known, so its record's words stand. */
const NAMES = [
  namedSession(ONE, { title: 'Index rebuild', client: 'codex' }),
  ...CLAUDE.map(({ session }, index) =>
    namedSession(session, {
      title: `Checks of the export of cards into a table, part ${index + 1}`,
    }),
  ),
]
const LONG_TITLE = 'Index rebuild after the move of every card into the new store, with its checks'

async function openCard(
  page: Page,
  locale: 'en' | 'ru',
  {
    width,
    sessionNames = NAMES,
    waiting = true,
  }: { width: number; sessionNames?: readonly NamedSession[]; waiting?: boolean },
  followers: object[],
) {
  await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width, height: 900 })
  await installBackend(page, {
    card: (read) => ({
      ...shortHolderCard(read),
      links: waiting ? read.links : [],
      subscribers: followers,
    }),
    openPlan: openPlanFor,
    sessionNames,
  })
  await page.goto(CARD)
  const drawer = page.locator('.drawer')
  await expect(drawer.locator('.card-facts')).toBeVisible()
  await expect(drawer).toHaveCSS('transform', 'none')
  await page.evaluate(() => document.fonts.ready)
  await page.mouse.move(0, 0)
  // Two frames, so a measurement reads the state the line has come to rest in.
  await frames(page.locator(':root'))
  return drawer
}

/** An element's box, which a test reads only once the element is laid out. */
async function box(target: Locator) {
  const bounds = await target.boundingBox()
  if (!bounds) throw new Error('not laid out')
  return { ...bounds, bottom: bounds.y + bounds.height, right: bounds.x + bounds.width }
}

/** Where each line of an element's words is drawn, by a Range over them, top to bottom. */
const drawnLines = (target: Locator) =>
  target.evaluate((node) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    const rects = [...range.getClientRects()].filter((rect) => rect.width > 0)
    return rects.map(({ left, right, top, bottom }) => ({ left, right, top, bottom }))
  })

/** The top of an element's first words, whatever box holds them. */
const wordsTop = (target: Locator) =>
  target.evaluate((node) => {
    const words = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    let text = words.nextNode()
    while (text && !text.textContent?.trim()) text = words.nextNode()
    range.selectNodeContents(text ?? node)
    return range.getBoundingClientRect().top
  })

/** What is drawn around an element itself: a ground, an edge, a ring or a shadow. */
const surround = (target: Locator) =>
  target.evaluate((node) => {
    const style = getComputedStyle(node)
    return {
      background: style.backgroundColor,
      border: ['Top', 'Right', 'Bottom', 'Left']
        .map((side) =>
          Number.parseFloat(style.getPropertyValue(`border-${side.toLowerCase()}-width`)),
        )
        .reduce((sum, width) => sum + width, 0),
      outline: style.outlineStyle,
      shadow: style.boxShadow,
    }
  })
const BARE = { background: 'rgba(0, 0, 0, 0)', border: 0, outline: 'none', shadow: 'none' }

for (const locale of ['ru', 'en'] as const)
  for (const width of [1280, 390]) {
    const at = `${locale} at ${width}`

    for (const waiting of [false, true])
      test(`${at}, ${waiting ? 'waiting' : 'ordinary'}: one follower stands under the holder on the head's left edge`, async ({
        page,
      }) => {
        const drawer = await openCard(page, locale, { width, waiting }, [follower(ONE, ONE_LABEL)])
        const line = drawer.locator('.card-subscriber-list')
        await expect(line).toBeVisible()
        const label = drawer.locator('.card-subscribers .card-row-label')
        await expect(label).toHaveText(LABEL[locale])
        const names = line.locator('.card-subscriber')
        // The conversation's title, as the holder over it goes by its own.
        await expect(names).toHaveText(['Index rebuild'])
        await expect(names.getByRole('button', { name: 'Index rebuild' })).toBeVisible()

        const block = await box(drawer.locator('.card-facts-block'))
        const [holderWords] = await drawnLines(drawer.locator('.card-holder-label'))
        const [labelWords] = await drawnLines(label)
        // The drawn words, not the boxes: both names start where the head's column starts.
        expect(labelWords.left, `${at}: the name against the holder's`).toBeCloseTo(
          holderWords.left,
          0,
        )
        expect(labelWords.left, `${at}: the name against the column`).toBeCloseTo(block.x, 0)
        // Only a blocker brings the holder and subscribers ahead of priority and labels.
        const holder = await box(drawer.locator('.card-holder-value'))
        const labels = await box(drawer.locator('.card-labels'))
        expect(labelWords.top).toBeGreaterThanOrEqual(holder.bottom - 1)
        expect(labelWords.bottom < labels.y).toBe(waiting)
        expect(holder.y > labels.bottom).toBe(!waiting)
        // The followers and their name share a line.
        const [nameWords] = await drawnLines(names.first())
        const tops = [await wordsTop(names.first()), await wordsTop(label)]
        expect(tops[0]).toBeCloseTo(tops[1], 0)
        // On the edge every value shares.
        expect(nameWords.left, `${at}: one edge`).toBeCloseTo(holder.x, 0)
        expect(nameWords.left - labelWords.right, `${at}: beside the label`).toBeGreaterThan(7)
        expect(await surround(line)).toEqual(BARE)
        expect(await surround(names.first())).toEqual(BARE)
      })

    // The holder following its own item is already named on the row above.
    for (const [who, followers] of [
      ['nobody follows', []],
      [
        'only the holder follows',
        [follower(IN_VSCODE, `claude (session ${IN_VSCODE})`, 'claude-code')],
      ],
    ] as const)
      test(`${at}: where ${who}, there is no line and no room for one`, async ({ page }) => {
        const drawer = await openCard(page, locale, { width }, [...followers])
        await expect(drawer.locator('.card-holder-value')).toBeVisible()
        await expect(drawer.locator('.card-subscribers')).toHaveCount(0)
        const holder = await box(drawer.locator('.card-holder-value'))
        // On this blocked card priority follows the holder across the rule, with one row gap on
        // each side: no track is left for absent subscribers.
        const next = await box(drawer.locator('.card-priority-row .card-row-value'))
        expect(next.y - holder.bottom).toBeCloseTo(8 + 1 + 8, 0)
      })
  }

/**
 * The handshake names the client as it likes; the server labels a session by the channel that
 * proved it, and shortens an id a label cannot carry. The card reads the server's label, so the
 * holder following its own item, under a client name of its own, is still the holder, and a
 * subagent is told as one of its conversation.
 */
test('a subscriber goes by its conversation, and the holder among them is told by its label', async ({
  page,
}) => {
  const night = '0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e'
  const sessionNames = [...NAMES, namedSession(night, { title: 'Night checks' })]
  const drawer = await openCard(page, 'en', { width: 1280, sessionNames }, [
    follower(IN_VSCODE, `claude (session ${IN_VSCODE})`, 'gemini-cli'),
    follower(ONE, ONE_LABEL, 'gemini-cli'),
    follower(night, `codex agent 3f2a9c4e1b7d6a05 (session ${night})`, 'codex', 'a'.repeat(60)),
  ])
  const names = drawer.locator('.card-subscribers .card-subscriber')
  await expect(names).toHaveText(['Index rebuild,', 'Subagent · Night checks'])
  await expect(drawer.locator('.card-subscribers')).not.toContainText('gemini')
})

/**
 * How a name is drawn, character by character: how many lines it takes, whether every break
 * between them falls at a space, where each line starts, and the widths it would have on one
 * line and its first and widest word, measured by a copy of its words in its own font outside
 * any line.
 */
const nameLayout = (name: Locator) =>
  name.evaluate((node) => {
    const range = document.createRange()
    const chars: { blank: boolean; left: number; right: number; top: number }[] = []
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      const data = text.textContent ?? ''
      for (const [at, char] of data.split('').entries()) {
        range.setStart(text, at)
        range.setEnd(text, at + 1)
        const rect = [...range.getClientRects()].find((found) => found.width > 0)
        const blank = char === ' ' || rect === undefined
        chars.push({ blank, left: rect?.left ?? 0, right: rect?.right ?? 0, top: rect?.top ?? 0 })
      }
    }
    let breaksAtSpaces = true
    let previous = -1
    for (const [at, char] of chars.entries()) {
      if (char.blank) continue
      const broke = previous >= 0 && char.top > chars[previous].top + 2
      if (broke && !chars.slice(previous + 1, at).some((between) => between.blank))
        breaksAtSpaces = false
      previous = at
    }
    const drawn = chars.filter((char) => !char.blank)
    // The link and what follows it share a baseline, but their glyph boxes may start a pixel
    // apart. Count line changes as for word breaks.
    const tops: number[] = []
    for (const char of drawn) {
      const lastTop = tops.at(-1)
      if (lastTop === undefined || Math.abs(lastTop - char.top) > 2) tops.push(char.top)
    }
    const words = (node.textContent ?? '').split(' ')
    const probe = document.createElement('span')
    probe.style.cssText = 'position: absolute; visibility: hidden; white-space: pre'
    node.append(probe)
    const width = (text: string) => {
      probe.textContent = text
      return probe.getBoundingClientRect().width
    }
    // Keep the link's own font in the measurement of the full name.
    const copy = node.cloneNode(true) as HTMLElement
    copy.style.cssText =
      'position: absolute; visibility: hidden; white-space: pre; width: max-content'
    node.append(copy)
    const oneLine = copy.getBoundingClientRect().width
    copy.remove()
    const measured = {
      oneLine,
      firstWord: width(words[0]),
      widestWord: Math.max(...words.map((word) => width(word))),
    }
    probe.remove()
    const [first] = drawn
    const last = drawn.at(-1) ?? first
    return {
      ...measured,
      breaksAtSpaces,
      lines: tops.length,
      lineStarts: tops.map((top) =>
        Math.min(...drawn.filter((char) => Math.abs(char.top - top) <= 2).map((char) => char.left)),
      ),
      right: Math.max(...drawn.map((char) => char.right)),
      firstTop: first.top,
      lastRight: last.right,
      lastTop: last.top,
      cut: node.scrollWidth > node.clientWidth,
    }
  })

/**
 * Every name of the row, each judged against the room it stands in: whole when it fits a line
 * and on more lines only when it does not, broken only between its words while each word fits,
 * every line it starts begun where the values begin, and whether it moved on although its first
 * word had room where the line before it ended, the case a name that broke inside itself shows.
 */
async function namesOf(line: Locator) {
  const room = await box(line)
  let before: { right: number; top: number } | null = null
  const read = []
  for (const name of await line.locator('.card-subscriber').all()) {
    const drawn = await nameLayout(name)
    const moved = before !== null && drawn.firstTop > before.top + 2
    const starts = moved || before === null ? drawn.lineStarts : drawn.lineStarts.slice(1)
    read.push({
      cut: drawn.cut || drawn.right > room.right + 0.5,
      lines: drawn.oneLine <= room.width ? drawn.lines === 1 : drawn.lines > 1,
      breaks: drawn.widestWord > room.width || drawn.breaksAtSpaces,
      edge: starts.every((start) => Math.abs(start - room.x) <= 0.5),
      forced: moved && room.right - (before?.right ?? room.x) - 8 >= drawn.firstWord,
    })
    before = { right: drawn.lastRight, top: drawn.lastTop }
  }
  return read
}

/**
 * The first name is short, so the next has room to start beside it even on a phone. The long
 * titles after it keep the names from all fitting the first line on a desktop.
 */
const MIXED = [SHORT, CODEX_AGENT, ...CLAUDE, follower(ONE, ONE_LABEL)]
const MIXED_NAMES = [
  ...NAMES.slice(1),
  namedSession(ONE, { title: 'Index rebuild after the move of cards', client: 'codex' }),
]

for (const locale of ['ru', 'en'] as const)
  for (const width of [320, 390, 760, 1280]) {
    const at = `${locale} at ${width}`

    test(`${at}: a name that fits a line moves to it whole, a wider one wraps at its words`, async ({
      page,
    }) => {
      const drawer = await openCard(page, locale, { width, sessionNames: MIXED_NAMES }, MIXED)
      const line = drawer.locator('.card-subscriber-list')
      await expect(line.locator('.card-subscriber')).toHaveCount(5)
      const names = await namesOf(line)
      const every = (key: 'cut' | 'lines' | 'breaks' | 'edge') => names.map((name) => name[key])
      expect(every('cut'), `${at}: nothing given way`).toEqual([false, false, false, false, false])
      expect(every('lines'), `${at}: whole on a line`).toEqual([true, true, true, true, true])
      expect(every('breaks'), `${at}: between words`).toEqual([true, true, true, true, true])
      expect(every('edge'), `${at}: from the values' edge`).toEqual([true, true, true, true, true])
      expect(
        names.some((name) => name.forced),
        `${at}: a name the line had room to start`,
      ).toBe(true)
      await expectNoSilentClipping(page, `${at}: mixed followers`)
    })
  }

for (const width of [390, 320])
  test(`at ${width} a name wider than the line wraps between its words and reads whole`, async ({
    page,
  }) => {
    const sessionNames = [namedSession(ONE, { title: LONG_TITLE, client: 'codex' })]
    const drawer = await openCard(page, 'ru', { width, sessionNames }, [CODEX_AGENT, SHORT])
    const long = drawer.locator('.card-subscriber').first()
    await expect(long).toHaveText(`Субагент · ${LONG_TITLE},`)
    const drawn = await nameLayout(long)
    const room = await box(drawer.locator('.card-subscriber-list'))
    expect(drawn.oneLine).toBeGreaterThan(room.width)
    expect(drawn.lines).toBeGreaterThan(1)
    expect(drawn.widestWord).toBeLessThan(room.width)
    expect(drawn.breaksAtSpaces, 'broken only between its words').toBe(true)
    expect(drawn.cut).toBe(false)
    await expect(long).not.toHaveCSS('text-overflow', 'ellipsis')
    const short = await nameLayout(drawer.locator('.card-subscriber').last())
    expect(short.oneLine).toBeLessThanOrEqual(room.width)
    expect(short.lines).toBe(1)
  })
