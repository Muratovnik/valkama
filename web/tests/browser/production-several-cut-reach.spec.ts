/**
 * Focus a key brings onto a control that cuts several of its own texts lays them whole together,
 * in the real app over the browser double. The oracle is the requirement (`DESIGN.md`, Hints):
 * one surface over the control holds all its cut texts whole, in reading order, from the first
 * one's first letter and in its type, joined by what the control shows between them; the pointer
 * still lays each over itself. Before, focus laid the first cut text alone: a row of the side
 * panel's list that cut its goal and its title showed the goal, and a keyboard reader who sees
 * never read the row's own title.
 *
 * At 1440 and 1024 pixels, in both languages, on the rail at its narrowest: Tab onto a pinned
 * item's row whose title it cuts, and whose goal on the line under it, lays the title and that
 * line at once, from the title's place and in its type; Escape takes it down and leaves focus on
 * the row; the pointer on the title lays the title alone where the key laid both, and on the goal
 * its line alone. At a phone's 390 and 320,
 * in the panel, only that nothing breaks: the words in the window and no sideways scroll. Each run
 * prints what it measured.
 */
import { expect } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import { messages } from '@/shared/i18n/index.ts'

import { busyFrame, liveRow as frameRow } from '../support/liveFrame.ts'
import { record } from './analyticsPage.ts'
import { installBackend } from './backend.ts'
import { pass, wholeText } from './hintFramesPage.ts'
import { installLiveStreams, liveRow, openFolds } from './liveWorkPage.ts'
import { globalScope } from './planningFixtures.ts'
import { test } from './test.ts'

test.use({ actionTimeout: 10_000 })
const check = expect.configure({ timeout: 10_000 })

type Lang = 'en' | 'ru'

const SETTINGS = serializePlatformRoute({ module_id: 'settings', scope: globalScope })
/** A goal and its item's title, each longer than a row of the list holds at any width. */
const GOAL = 'Keep the ground station replay whole across every restart of the night shift'
const TITLE =
  'Name every pass the replay skipped instead of dropping it, and keep the counts the audit checked'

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
const isCut = (text: Locator) => text.evaluate((box) => box.scrollWidth > box.clientWidth + 1)

/**
 * The live work with a pinned item under a goal, the goal's title said before the item's on the
 * item's row: on the rail at its narrowest, or in the phone's panel. Its row, link, goal and title.
 */
async function openRow(page: Page, lang: Lang, width: number) {
  await page.setViewportSize({ width, height: 844 })
  await installBackend(page)
  const streams = await installLiveStreams(page)
  await page.goto(SETTINGS)
  await check.poll(() => streams.open()).toHaveLength(1)
  const frame = busyFrame()
  frame.spaces.push({
    key: 'LONG',
    name: 'Long',
    projects: [{ project_id: 'example-project', display_name: 'Example project' }],
    default_project: 'example-project',
    rows: [
      frameRow('LONG-1', { kind: 'goal', title: GOAL, state: 'working' }),
      frameRow('LONG-2', { parent: 'LONG-1', title: TITLE, pinned: true }),
    ],
    sessions: [],
  })
  await streams.live(frame)
  const phone = width < 700
  const within = phone ? '.side-panel-body' : '.nav-work-list'
  if (phone) {
    await page.locator('.nav-work-rail').click()
    await check(page.locator(within)).toBeVisible()
  } else {
    const edge = page.getByRole('separator', { name: messages[lang].navigation.resize })
    await edge.focus()
    await page.keyboard.press('Home')
    await edge.blur()
  }
  await openFolds(page, within)
  const row = liveRow(page, 'LONG-2', within)
  await row.scrollIntoViewIfNeeded()
  await pass(page, 300)
  await check(row).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  const link = row.locator('.nav-row-link')
  // The panel's compact row says the goal before the title, the rail's on the line under it.
  const goal = row.locator(phone ? '.nav-row-goal' : '.detail-place')
  return { link, goal, title: row.locator('.nav-row-title') }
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

for (const lang of ['en', 'ru'] as const)
  for (const width of [1440, 1024])
    test.describe(`in ${lang} at ${width}px`, () => {
      test.use({ locale: lang === 'ru' ? 'ru-RU' : 'en-US' })

      test('Tab onto a row that cuts its goal and its title lays both whole as one line', async ({
        page,
      }, info) => {
        const { link, goal, title } = await openRow(page, lang, width)
        const whole = wholeText(page)
        expect(await isCut(goal), 'the rail cuts the goal').toBe(true)
        expect(await isCut(title), 'and the title').toBe(true)

        await tabOnto(page, link)
        const line = new RegExp(`2\\s·\\s${GOAL}$`, 'u')
        await check(whole, 'the title and the line under it, whole').toHaveText(
          new RegExp(`^${TITLE}.*${line.source}`, 'u'),
        )
        await check(whole, 'on one surface').toHaveCount(1)
        const keyed = await look(page)
        await page.screenshot({ path: info.outputPath(`rail-${lang}-${width}.png`) })

        await page.keyboard.press('Escape')
        await check(whole, 'Escape takes them down').toBeHidden()
        await check(link, 'and leaves focus on the row').toBeFocused()

        await title.hover()
        await check(whole, 'the pointer on the title lays the title alone').toHaveText(TITLE)
        const pointed = await look(page)
        expect(pointed, 'where the key laid both, and in the same type').toEqual(keyed)
        // The title's whole words run on over the row and hold up under the pointer: away first.
        await page.mouse.move(width - 2, 842)
        await check(whole, 'off the row, the title’s words go').toBeHidden()
        await goal.hover()
        await check(whole, 'and on the goal its line alone').toHaveText(line)
        await record(info, `rail ${lang} ${width}`, { keyed, pointed })
      })
    })

for (const lang of ['en', 'ru'] as const)
  for (const width of [390, 320])
    test.describe(`in ${lang} at ${width}px`, () => {
      test.use({ locale: lang === 'ru' ? 'ru-RU' : 'en-US' })

      test('Tab onto a panel row that cuts its goal and its title breaks nothing', async ({
        page,
      }, info) => {
        const { link, goal, title } = await openRow(page, lang, width)
        expect(await isCut(goal), 'the panel cuts the goal').toBe(true)
        expect(await isCut(title), 'and the title').toBe(true)
        await tabOnto(page, link)
        await check(wholeText(page)).toHaveText(`${GOAL} › ${TITLE}`)
        await page.screenshot({ path: info.outputPath(`panel-${lang}-${width}.png`) })
        await inWindow(page, info, `panel ${lang} ${width}`)
      })
    })
