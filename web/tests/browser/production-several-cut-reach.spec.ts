/**
 * Focus a key brings onto a control that cuts several of its own texts lays them whole together,
 * in the real app over the browser double. The oracle is the requirement (`DESIGN.md`, Hints):
 * one surface over the control holds all its cut texts whole, in reading order, from the first
 * one's first letter and in its type; the pointer still lays each over itself. Before, focus laid
 * the first cut text alone, and a keyboard reader who sees never read the other.
 *
 * At 1440 and 1024 pixels, in both languages, on a row of what the home page says was opened last, one link
 * that holds a title of two lines and one line of what it is and where: Tab onto a row that cuts
 * both lays the title and that line at once, from the title's place and in its type; Escape takes
 * it down and leaves focus on the row; the pointer on the title lays the title alone where the key
 * laid both, and on the line its words alone. At a phone's 390 and 320 only that nothing breaks:
 * the words in the window and no sideways scroll. Each run prints what it measured.
 */
import { expect } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import { messages } from '@/shared/i18n/index.ts'

import { record } from './analyticsPage.ts'
import { installBackend } from './backend.ts'
import { pass, wholeText } from './hintFramesPage.ts'
import { globalScope, now, shellSpaceFor, spaceRef } from './planningFixtures.ts'
import { test } from './test.ts'

test.use({ actionTimeout: 10_000 })
const check = expect.configure({ timeout: 10_000 })

type Lang = 'en' | 'ru'

const HOME = serializePlatformRoute({ module_id: 'planning', scope: globalScope })
/** A title of the most letters there can be, wide ones, so two lines of the row cannot hold it. */
const TITLE =
  'NAME EVERY PASS THE REPLAY SKIPPED INSTEAD OF DROPPING IT AND KEEP THE COUNTS THE AUDIT CHECKED, FOR EACH STATION OF THE NETWORK, EACH NIGHT SHIFT AND EACH RESTART, IN EVERY REPORT THE CREW OPENS'
const SPACE =
  'Ground station replay whole across every restart of the night shift, with the passes it skipped and the counts the audit checked, for each station of the network and each report the crew opens'

/** Where the whole words stand and the type they are drawn in. */
const look = (page: Page) =>
  wholeText(page).evaluate((whole) => {
    const { left, top } = whole.getBoundingClientRect()
    const style = getComputedStyle(whole)
    return {
      left: Math.round(left),
      top: Math.round(top),
      font: `${style.fontStyle} ${style.fontWeight} ${style.fontSize}/${style.lineHeight} ${style.fontFamily}`,
    }
  })

/** Whether the text shows less than it holds. */
const isCut = (text: Locator) =>
  text.evaluate(
    (box) => box.scrollWidth > box.clientWidth + 1 || box.scrollHeight > box.clientHeight + 1,
  )

/** The one task the home page says was opened, whose row cuts both its texts. */
async function openRow(page: Page, lang: Lang, width: number) {
  await page.setViewportSize({ width, height: 1400 })
  await page.addInitScript(
    (entry) => localStorage.setItem('valkama-recent', JSON.stringify([entry])),
    { ...spaceRef, kind: 'task', reference: 'MAIN-41', title: TITLE, at: Date.parse(now) },
  )
  await installBackend(page, {
    contextSpaces: [{ ...shellSpaceFor(spaceRef), name: SPACE }],
  })
  await page.goto(HOME)
  const link = page
    .getByRole('region', { name: messages[lang].home.recent, exact: true })
    .getByRole('link')
  await check(link).toHaveCount(1)
  await link.scrollIntoViewIfNeeded()
  await page.evaluate(() => document.fonts.ready)
  await pass(page, 300)
  const line = `MAIN-41 · ${SPACE}`
  return { line, link, title: link.getByText(TITLE), where: link.getByText(line, { exact: true }) }
}

/** Focus a key brings onto the link: from the control before it, by Tab. */
async function tabOnto(page: Page, link: Locator) {
  await link.focus()
  await page.keyboard.press('Shift+Tab')
  await check(link, 'off the link').not.toBeFocused()
  await page.keyboard.press('Tab')
  await check(link, 'and back onto it by Tab').toBeFocused()
}

/** Where the whole words stand against the window, and whether the page scrolls sideways. */
async function inWindow(page: Page, info: TestInfo, name: string) {
  const box = await wholeText(page).evaluate((whole) => {
    const { left, top, right, bottom } = whole.getBoundingClientRect()
    return { left, top, right, bottom }
  })
  const room = await page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
    sideways: document.documentElement.scrollWidth > window.innerWidth,
  }))
  await record(info, name, { box, room })
  expect.soft(room.sideways, 'no sideways scroll').toBe(false)
  expect
    .soft(
      box.left >= 0 && box.top >= 0 && box.right <= room.width && box.bottom <= room.height,
      'the whole words in the window',
    )
    .toBe(true)
}

const literal = (text: string) => text.replace(/[$()*+.?[\\\]^{|}]/gu, '\\$&')

for (const lang of ['en', 'ru'] as const)
  for (const width of [1440, 1024])
    test.describe(`in ${lang} at ${width}px`, () => {
      test.use({ locale: lang === 'ru' ? 'ru-RU' : 'en-US' })

      test('Tab onto a row that cuts its title and its line lays both whole together', async ({
        page,
      }, info) => {
        const { line, link, title, where } = await openRow(page, lang, width)
        const whole = wholeText(page)
        expect(await isCut(title), 'the row cuts the title').toBe(true)
        expect(await isCut(where), 'and the line under it').toBe(true)

        await tabOnto(page, link)
        await check(whole, 'the title and the line under it, whole').toHaveText(
          new RegExp(`^${literal(TITLE)}.*${literal(line)}$`, 'u'),
        )
        await check(whole, 'on one surface').toHaveCount(1)
        const keyed = await look(page)
        await page.screenshot({ path: info.outputPath(`recent-${lang}-${width}.png`) })

        await page.keyboard.press('Escape')
        await check(whole, 'Escape takes them down').toBeHidden()
        await check(link, 'and leaves focus on the row').toBeFocused()

        await title.hover()
        await check(whole, 'the pointer on the title lays the title alone').toHaveText(TITLE)
        const pointed = await look(page)
        expect(pointed, 'where the key laid both, and in the same type').toEqual(keyed)
        // The title's whole words lie over the line and hold up under the pointer: away first.
        await page.mouse.move(width - 2, 2)
        await check(whole, 'off the row, the title’s words go').toBeHidden()
        await where.hover()
        await check(whole, 'and on the line its words alone').toHaveText(line)
        await record(info, `recent ${lang} ${width}`, { keyed, pointed })
      })
    })

for (const lang of ['en', 'ru'] as const)
  for (const width of [390, 320])
    test.describe(`in ${lang} at ${width}px`, () => {
      test.use({ locale: lang === 'ru' ? 'ru-RU' : 'en-US' })

      test('Tab onto a row that cuts its title and its line breaks nothing', async ({
        page,
      }, info) => {
        const { line, link, title, where } = await openRow(page, lang, width)
        expect(await isCut(title), 'the row cuts the title').toBe(true)
        expect(await isCut(where), 'and the line under it').toBe(true)
        await tabOnto(page, link)
        await check(wholeText(page)).toHaveText(
          new RegExp(`^${literal(TITLE)}.*${literal(line)}$`, 'u'),
        )
        await page.screenshot({ path: info.outputPath(`recent-${lang}-${width}.png`) })
        await inWindow(page, info, `recent ${lang} ${width}`)
      })
    })
