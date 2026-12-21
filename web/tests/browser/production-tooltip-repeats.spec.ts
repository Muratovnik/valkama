/**
 * What a hover hint says in the built application: never the words its anchor already shows.
 * Every hint states its kind; a `clipped` one shows only while its words are cut, so it is the
 * one hint allowed to say them, and the sweep leaves it out. The rest are swept by pointing at
 * every anchor on the board, the navigation with its quiet work unfolded, an opened card, its
 * «…» menu, its Relations, its Chain and its `@` list, and a card no fixture shows
 * otherwise, which asks a question, has a parent and holds a pasted picture, in both languages.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { richUsage, usageAnswer } from '../fixtures/usage.ts'
import { busyFrame } from '../support/liveFrame.ts'
import { installBackend } from './backend.ts'
import { openBoard, serve } from './boardPage.ts'
import { ASKING_HEAD, openHead, PICTURE } from './cardHeadPage.ts'
import { serve as serveChain, smallChain } from './chainFixtures.ts'
import { drawnColours } from './contrast.ts'
import { LONG_PATH } from './documentBackend.ts'
import { openMentionList } from './editorPage.ts'
import { hintsFadedIn } from './hintFramesPage.ts'
import { installLiveStreams } from './liveWorkPage.ts'
import { heldCard, openPlanFor } from './openSessionFixtures.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'
import { test } from './test.ts'

const CARD = serializePlatformRoute({
  module_id: 'planning',
  scope: spaceScope,
  entity: planningWorkItemEntity(workItemRef),
})

type Locale = 'en' | 'ru'

const WORDS = {
  en: { action: 'Open in VS Code', picture: 'Open the picture full size', state: 'open' },
  ru: { action: 'Открыть в VS Code', picture: 'Открыть картинку целиком', state: 'открыта' },
  // The signs beside a session button's name say whose client it is (DESIGN.md «Hints»).
  client: 'Claude Code',
} as const

async function prepare(page: Page, locale: Locale, width: number) {
  await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
  await page.setViewportSize({ width, height: 900 })
  // The hint's delay runs on this clock, so a test can say that no hint came after it.
  await page.clock.install()
}

/** The board, with the navigation's live work and its quiet work unfolded where it stands. */
async function board(page: Page, locale: Locale, width = 1280) {
  await prepare(page, locale, width)
  await installBackend(page)
  await serve(page)
  const streams = await installLiveStreams(page)
  await openBoard(page)
  // The frame first: a space's stream is sent it as it opens, and the stream the
  // shell started with closes then.
  await streams.live(busyFrame())
  await expect.poll(() => streams.open()).toHaveLength(1)
  const fold = page.locator('.nav-fold-toggle').first()
  if (width > 390) {
    await fold.click()
    await expect(fold).toHaveAttribute('aria-expanded', 'true')
  }
}

async function card(page: Page, locale: Locale, width = 1280, before?: () => Promise<unknown>) {
  await prepare(page, locale, width)
  await installBackend(page, { card: heldCard, openPlan: openPlanFor })
  await before?.()
  await page.route('**/api/planning/work-item/usage?*', (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify(usageAnswer(richUsage())),
    }),
  )
  await page.goto(CARD)
  const drawer = page.locator('.drawer')
  await expect(drawer.locator('.card-facts .card-row-value')).toBeVisible()
  await expect(drawer.getByRole('tab', { name: /^(?:Analytics|Аналитика)$/u })).toBeVisible()
  await expect(drawer).toHaveCSS('transform', 'none')
  return drawer
}

interface Shown {
  /** The anchor shows less of its words than it holds. */
  cut: boolean
  hint: string
  kind: string
  visible: string
  /** The anchor's own words, which a detail says first while they are cut. */
  words: string | null
}

/**
 * The hint showing under the pointer at `x, y`, its anchor's kind and the words the anchor
 * shows. A word inside a box cut to nothing, a hidden or a transparent one is not shown. The
 * anchor's own words, said whole over a detail while they are cut, are read apart: a cut
 * word is not on screen. A cut text's words laid whole over it are its hint as well.
 */
function readShown([x, y]: [number, number]): Shown | null {
  const hint = document.querySelector('.tooltip-hint, .whole-text')
  const anchor = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-tooltip]')
  if (!hint || !anchor) return null
  // The hint's own words, without the state under them or the copy read to assistive technology.
  const main = hint.cloneNode(true) as HTMLElement
  for (const extra of main.querySelectorAll('.tooltip-note, .tooltip-words, [role="tooltip"]'))
    extra.remove()
  const seen = (node: Text) => {
    for (let at = node.parentElement; at; at = at.parentElement) {
      const style = getComputedStyle(at)
      const box = at.getBoundingClientRect()
      if (!at.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false
      if (style.clipPath !== 'none' || (style.clip !== 'auto' && style.clip !== '')) return false
      if (box.width <= 1 || box.height <= 1) return false
      if (at === anchor) return true
    }
    return true
  }
  const words: string[] = []
  const walker = document.createTreeWalker(anchor, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode())
    if (seen(node as Text)) words.push(node.textContent ?? '')
  return {
    hint: main.textContent ?? '',
    cut: [anchor, ...anchor.querySelectorAll<HTMLElement>('*')].some((box) => {
      const style = getComputedStyle(box)
      return style.overflowX !== 'visible' && box.scrollWidth > box.clientWidth
    }),
    kind: anchor.dataset.tooltipKind ?? '',
    visible: words.join(' '),
    words: hint.querySelector('.tooltip-words')?.textContent ?? null,
  }
}

const tokens = (text: string) =>
  text
    .toLowerCase()
    .split(/\s+/u)
    .map((word) => word.replaceAll(/^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu, ''))
    .filter(Boolean)

/** Whether `part` stands, word for word and in order, inside `whole`. */
function within(part: string[], whole: string[]) {
  if (part.length === 0 || part.length > whole.length) return false
  for (let start = 0; start + part.length <= whole.length; start += 1)
    if (part.every((word, index) => whole[start + index] === word)) return true
  return false
}

const repeats = ({ hint, visible }: Shown) => {
  const [said, shown] = [tokens(hint), tokens(visible)]
  return within(shown, said) || within(said, shown)
}

/** Point at every anchor on screen inside `where` and list each hint that says its words. */
async function sweep(page: Page, where: Locator) {
  const viewport = page.viewportSize() ?? { width: 0, height: 0 }
  const anchors = where.locator('[data-tooltip]')
  const said: string[] = []
  let pointed = 0
  for (let index = 0, count = await anchors.count(); index < count; index += 1) {
    const box = await anchors.nth(index).boundingBox()
    if (!box || box.width < 2 || box.height < 2) continue
    const point: [number, number] = [box.x + box.width / 2, box.y + box.height / 2]
    if (point[0] < 0 || point[1] < 0 || point[0] > viewport.width || point[1] > viewport.height)
      continue
    await page.mouse.move(...point)
    await page.clock.runFor(1000)
    const shown = await page.evaluate(readShown, point)
    if (!shown) continue
    pointed += 1
    if (shown.words !== null && !shown.cut)
      said.push(`${shown.kind}: «${shown.visible.trim()}» whole, and said again → «${shown.words}»`)
    if (shown.kind !== 'clipped' && repeats(shown))
      said.push(`${shown.kind || 'no kind'}: «${shown.visible.trim()}» → «${shown.hint}»`)
  }
  return { pointed, said }
}

for (const locale of ['en', 'ru'] as const) {
  test(`no hint on the board or the navigation says what its anchor shows, ${locale}`, async ({
    page,
  }) => {
    await board(page, locale)
    const { pointed, said } = await sweep(page, page.locator('.app-nav-shell, .work-item-board'))
    expect(pointed).toBeGreaterThan(2)
    expect(said).toEqual([])
  })

  test(`no hint on an opened card says what its anchor shows, ${locale}`, async ({ page }) => {
    const drawer = await card(page, locale)
    const { pointed, said } = await sweep(page, drawer)
    expect(pointed).toBeGreaterThan(2)
    expect(said).toEqual([])
  })

  // The card above is held by a session, whose button names it; a holder with no session is
  // its name on the line, and its hint said that name again over the claim.
  test(`no hint on a card a plain executor holds says its name, ${locale}`, async ({ page }) => {
    await prepare(page, locale, 1280)
    const drawer = await openHead(page, { asking: true, goal: 'MAIN-12', picture: true })
    const name = drawer.locator('.card-holder-name')
    await expect(name).toHaveText('codex')
    await pointAt(page, name)
    await expect(hint(page)).toBeVisible()
    await expect(hint(page)).not.toContainText('codex')
    const { pointed, said } = await sweep(page, drawer)
    expect(pointed).toBeGreaterThan(2)
    expect(said).toEqual([])
  })

  // The card's «…» menu is not swept: `VMenu` gives a hint to its trigger alone and none to a
  // row, so no row can say again what it shows. That a popup's own rows still speak while it
  // silences the rest is production-hint-under-popup.spec.ts's.
  test(`no hint in a card's Relations or its Chain says what its anchor shows, ${locale}`, async ({
    page,
  }) => {
    const small = smallChain()
    const drawer = await card(page, locale, 1280, async () => {
      await serveChain(page, small.chain, small.items)
    })
    await drawer.getByRole('tab', { name: /^(Relations|Связи)$/u }).click()
    const chain = drawer.locator('section.chain')
    await expect(chain.locator('.chain-row').first()).toBeVisible()
    const head = await sweep(page, drawer)
    await chain.evaluate((node) => node.scrollIntoView({ block: 'start' }))
    const inChain = await sweep(page, drawer)
    await drawer.locator('.relations .link-row').first().scrollIntoViewIfNeeded()
    await expect(drawer.locator('.relations .link-row').first()).toBeInViewport()
    const inRelations = await sweep(page, drawer)
    expect(head.pointed + inRelations.pointed).toBeGreaterThan(2)
    expect(head.pointed + inChain.pointed).toBeGreaterThan(2)
    expect([...head.said, ...inRelations.said, ...inChain.said]).toEqual([])
  })

  test(`no hint in the \`@\` list says what its anchor shows, and a cut path says itself whole, ${locale}`, async ({
    page,
  }) => {
    // The card now fills the workspace. Leave the path less than its full width.
    await prepare(page, locale, 800)
    const { list } = await openMentionList(page)
    const path = list.getByText(LONG_PATH, { exact: true })
    await path.hover()
    await page.clock.runFor(1000)
    await expect(page.locator('.whole-text')).toHaveText(LONG_PATH)
    const { pointed, said } = await sweep(page, list)
    expect(pointed).toBeGreaterThan(0)
    expect(said).toEqual([])
  })
}

const hint = (page: Page) => page.locator('.tooltip-hint')

async function pointAt(page: Page, target: Locator) {
  await target.scrollIntoViewIfNeeded()
  await target.hover()
  await page.clock.runFor(1000)
}

/** A word of a line that is cut rather than wrapped, with its hint while it is cut. */
const ONE_LINE_WORD = ['trimmed-word', 'one-line']

/**
 * A control's word as drawn: the one-line classes it has, whether it is cut, the lines it takes,
 * and its sign's box with the size the sign is drawn at.
 */
function drawnLine(node: Element) {
  const word = node.querySelector('.card-question-word') ?? node
  const sign = node.querySelector('svg.lucide')
  const box = sign?.getBoundingClientRect()
  // The lines of the words themselves: a reference's box reaches under its words, the room a
  // pointer hits (`.rich-reference`), and its bottom is not a second line.
  const range = document.createRange()
  const lines = new Set<number>()
  const walker = document.createTreeWalker(word, NodeFilter.SHOW_TEXT)
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    range.selectNodeContents(text)
    for (const rect of range.getClientRects())
      if (rect.width > 0) lines.add(Math.round(rect.bottom))
  }
  return {
    classes: [...word.classList].filter((name) => name === 'trimmed-word' || name === 'one-line'),
    cut: word.scrollWidth > word.clientWidth,
    lines: lines.size,
    sign: box ? [box.width, box.height, Number(sign?.getAttribute('width'))] : null,
  }
}

for (const width of [1280, 390] as const)
  for (const locale of ['en', 'ru'] as const) {
    test(`a tile and its label chip show no hint at ${width}px, ${locale}`, async ({ page }) => {
      await board(page, locale, width)
      const sheet = page.locator('[data-reference="MAIN-430"] .work-item-tile')
      await pointAt(page, sheet.locator('.tile-title'))
      await expect(hint(page)).toHaveCount(0)
      await pointAt(page, sheet.locator('.label-chip').first())
      await expect(hint(page)).toHaveCount(0)
    })

    test(`the executor hints one action over a quiet state, and the usage line none, at ${width}px, ${locale}`, async ({
      page,
    }) => {
      const drawer = await card(page, locale, width)
      const button = drawer.locator('.card-holder button.open-action')
      const shown = await drawer.locator('.card-holder .open-action-name').textContent()
      const name = shown?.trim() ?? ''
      expect(name).not.toBe('')
      // The client sign at the centre has a separate hint. Point at the external action.
      await pointAt(page, button.locator('.open-action-words > .v-icon'))
      await expect(hint(page)).toBeVisible()
      const note = hint(page).locator('.tooltip-note')
      // The fixture registers a session but sends no active turn for it.
      await expect(note).toHaveText(`${WORDS.client} · ${WORDS[locale].state}`)
      const lines = await hint(page).evaluate((node) => {
        const text = [...node.childNodes].find(
          (child) => child.nodeType === Node.TEXT_NODE && child.textContent?.trim(),
        )
        const range = document.createRange()
        range.selectNodeContents(text ?? node)
        const action = range.getClientRects()
        const below = node.querySelector('.tooltip-note')?.getBoundingClientRect()
        return {
          action: text?.textContent?.trim() ?? '',
          actionLines: new Set([...action].map((rect) => Math.round(rect.top))).size,
          actionBottom: Math.max(...[...action].map((rect) => rect.bottom)),
          noteLines: Math.round(
            (below?.height ?? 0) / Number.parseFloat(getComputedStyle(node).lineHeight),
          ),
          noteTop: below?.top ?? 0,
        }
      })
      // One line for what a press does, the state on its own line under it.
      expect(lines.action).toBe(WORDS[locale].action)
      expect(lines.actionLines).toBe(1)
      expect(lines.noteLines).toBe(1)
      expect(lines.noteTop).toBeGreaterThanOrEqual(lines.actionBottom - 1)
      await expect(hint(page).locator('.tooltip-words')).toHaveCount(0)
      expect(lines.action).not.toContain(name)
      expect(lines.action).not.toContain('coordinator')
      await expect(note).not.toContainText('coordinator')
      // The state is in the quiet ink, still legible on the hint's ground.
      const [quiet, main] = await Promise.all([
        note.evaluate((node) => getComputedStyle(node).color),
        hint(page).evaluate((node) => getComputedStyle(node).color),
      ])
      expect(quiet).not.toBe(main)
      await hintsFadedIn(page)
      const drawn = await note.evaluate(drawnColours, 'own' as const)
      expect(drawn.contrast).toBeGreaterThanOrEqual(4.5)

      const read = drawer.locator('.card-holder .holder-read')
      const cut = await read
        .locator('.open-action-name')
        .evaluate((word) => word.scrollWidth > word.clientWidth)
      expect(width > 390 || cut, 'the phone fixture must clip the holder name').toBe(true)
      await pointAt(page, read)
      const id = await read.locator('.holder-id').textContent()
      await expect(hint(page).locator('.tooltip-words')).toHaveText(cut ? [`${name} · ${id}`] : [])
      await drawer.getByRole('tab', { name: /^(?:Analytics|Аналитика)$/u }).click()
      await pointAt(page, drawer.locator('.usage-line'))
      await expect(hint(page)).toHaveCount(0)
    })

    test(`«Answer», the parent's link and a picture hint by their kinds at ${width}px, ${locale}`, async ({
      page,
    }) => {
      await prepare(page, locale, width)
      const drawer = await openHead(page, ASKING_HEAD)
      const answer = drawer.locator('.card-question')
      const link = drawer.locator('.card-parent-link')
      const picture = drawer.locator('button.rich-image')
      const measured = {
        answer: await answer.evaluate(drawnLine),
        link: await link.evaluate(drawnLine),
      }
      console.log(`asking ${locale} ${width}px ${JSON.stringify(measured)}`)
      // «Answer» on one line, its sign at the size it is drawn at; it says itself again only
      // while its word is cut.
      await expect(answer).toHaveAttribute('data-tooltip-kind', 'clipped')
      expect(measured.answer).toMatchObject({ classes: ONE_LINE_WORD, lines: 1 })
      const [across, down, size] = measured.answer.sign ?? []
      expect(size).toBe(16)
      for (const side of [across, down]) expect(Math.abs((side ?? 0) - 16)).toBeLessThanOrEqual(0.5)
      await pointAt(page, answer)
      await expect(hint(page)).toHaveText(measured.answer.cut ? [/Answer|Ответить/u] : [])
      // The parent's link is a word of the line, on one line, cut with its hint if it must be.
      await expect(link).toHaveText('MAIN-12')
      expect(measured.link).toMatchObject({ classes: ONE_LINE_WORD, lines: 1 })
      // The picture's button names what a press opens.
      await expect(picture).toHaveAttribute('data-tooltip-kind', 'name')
      await pointAt(page, picture)
      await expect(hint(page)).toBeVisible()
      const centre = await picture.evaluate((node) => {
        const box = node.getBoundingClientRect()
        return [box.x + box.width / 2, box.y + box.height / 2] as [number, number]
      })
      const shown = await page.evaluate(readShown, centre)
      expect({ hint: shown?.hint.trim(), kind: shown?.kind }).toEqual({
        hint: `${WORDS[locale].picture}: ${PICTURE}`,
        kind: 'name',
      })
      const { pointed, said } = await sweep(page, drawer)
      expect(pointed).toBeGreaterThan(2)
      expect(said).toEqual([])
    })
  }
