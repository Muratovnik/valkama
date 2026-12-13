/**
 * Focus a key brings onto a control whose cut words stand beside it, in what labels or describes
 * it, rather than in it, in the real app over the browser double. The oracle is the requirement
 * (`DESIGN.md`, Hints): focus a key brings shows the whole words of what it stands on at once, and
 * a control's own words are what it holds and what labels or describes it, so focus on it lays the
 * first of them that is cut. Before, focus on such a control showed nothing: the words were looked
 * for only in it and in what holds it, so a keyboard reader who sees never read them.
 *
 * At 1440 and 1024 pixels, in both languages:
 * - in a space's window (`SpaceProjects`), Tab onto the default's radio lays its project's cut
 *   folder whole; ↓ to the next radio lays that one's; a width that leaves the folder whole takes
 *   it down with focus still on the radio, and one that cuts it lays it again; Escape takes it down
 *   and leaves focus there. The radio is named by the project's name and described by its folder,
 *   each once.
 * - in a question's form (`RequestOption`), Tab back onto an option's radio lays the cut excerpt
 *   its `<label>` holds; ↓ lays the next option's, ↓ to an option with no description lays none;
 *   Escape takes it down. The radio is named by its label alone, as before, and described by none
 *   of the excerpt.
 * - the pointer's path is as before: a press on a radio lays nothing, and the pointer resting on
 *   the cut words lays them.
 *
 * At a phone's 390 and 320 only that nothing breaks: the focused radio and the whole words in the
 * window, and no sideways scroll. Each run prints what it measured.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import type { InputRequestField } from '@/shared/api/inputRequestModel.ts'

import { record } from './analyticsPage.ts'
import { focusedNode } from './focusedNode.ts'
import { boxOf, wholeText } from './hintFramesPage.ts'
import { asked } from './questionBackend.ts'
import { openQuestion } from './questionPage.ts'
import {
  installSpaceWindowBackend,
  LONG_SPACE_NAMES,
  longSpaceWorld,
} from './spaceWindowBackend.ts'
import { openPortfolio, WORDS } from './spaceWindowPage.ts'
import { test } from './test.ts'

test.use({ actionTimeout: 10_000 })
const check = expect.configure({ timeout: 10_000 })

const [FIRST_NAME, NEXT_NAME] = LONG_SPACE_NAMES

/** Two paragraphs: each option's description runs on, so its row shows a cut excerpt of it. */
const KEEP_TEXT =
  'Keep the replay queue of the ground station where it stands, with its handover notes read by the night shift before each pass.\n\nNothing moves, so nothing has to be undone.'
const MOVE_TEXT =
  'Move the replay queue onto the shared intake of the hangar, with the counts checked against the last audit before the move.\n\nUndoing it takes a day and requires a second audit of every handover recorded after the move.'
const KEEP = 'Keep the queue'
const MOVE = 'Move the queue'
const LEAVE = 'Leave it to the shift'
const excerptField: InputRequestField = {
  id: 'queue',
  label: 'Queue',
  type: 'choice',
  required: true,
  options: [
    { id: 'keep', label: KEEP, description: KEEP_TEXT },
    { id: 'move', label: MOVE, description: MOVE_TEXT },
    { id: 'leave', label: LEAVE },
  ],
}
/** The words a cut excerpt's hint says whole: its description as plain text, on one line. */
const plain = (text: string) => text.replaceAll(/\s+/gu, ' ')

/** A text with no white space: what is left of it whatever spaces join its parts. */
const unspaced = (text: string | null) => text?.replaceAll(/\s+/gu, '') ?? null

/** Whether the element, or a box in it, holds more than it shows across. */
const cut = (text: Locator) =>
  text.evaluate((element) =>
    [element, ...element.querySelectorAll('*')].some((box) => box.scrollWidth > box.clientWidth),
  )

/** Widen `box` five times past the window, as a panel that widens does, or give it back. */
const widen = (box: Locator, wide: boolean) =>
  box.evaluate((element: HTMLElement, on) => {
    element.style.maxWidth = on ? 'none' : ''
    element.style.width = on ? `${window.innerWidth * 5}px` : ''
  }, wide)

/** The space's window open on the long space, and its rows by their project's name. */
async function openProjects(page: Page, lang: 'en' | 'ru', width: number, height: number) {
  const state = longSpaceWorld()
  await installSpaceWindowBackend(page, state)
  await openPortfolio(page, { width, height })
  await page.getByRole('button', { name: WORDS[lang].configure('LNG') }).click()
  const dialog = page.getByRole('dialog', { name: WORDS[lang].editTitle('LNG') })
  const rows = dialog.locator('[data-project]')
  await check(rows).toHaveCount(LONG_SPACE_NAMES.length)
  await page.evaluate(() => document.fonts.ready)
  // Measured once the window has come in, not on its way.
  await page.waitForFunction(
    () => document.getAnimations().every(({ playState }) => playState !== 'running'),
    undefined,
    { timeout: 10_000 },
  )
  const row = (name: string) =>
    rows.filter({ has: page.locator('[data-part="name"]', { hasText: name }) })
  const rootOf = (name: string) =>
    state.projects.find((project) => project.display_name === name)?.root ?? ''
  return { dialog, row, rootOf }
}

/** The question's form open, its radios by their labels and its rows' cut excerpts. */
async function openForm(page: Page, lang: 'en' | 'ru', width: number, height: number) {
  await page.setViewportSize({ width, height })
  await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), lang)
  const { card } = await openQuestion(page, [asked({ fields: [excerptField] })])
  const radio = (label: string) => card.getByRole('radio', { name: label, exact: true })
  const excerpt = (label: string) =>
    card
      .locator('.request-option')
      .filter({ has: page.getByRole('radio', { name: label, exact: true }) })
      .locator('[data-tooltip-kind="clipped"]')
  await check(radio(KEEP)).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  return { card, radio, excerpt }
}

for (const lang of ['en', 'ru'] as const)
  for (const width of [1440, 1024])
    test.describe(`in ${lang} at ${width}px`, () => {
      test.use({ locale: lang === 'ru' ? 'ru-RU' : 'en-US' })

      test("focus on a project's radio lays its cut folder whole", async ({ page }, info) => {
        const { dialog, row, rootOf } = await openProjects(page, lang, width, 900)
        const whole = wholeText(page)
        const [first, next] = [row(FIRST_NAME), row(NEXT_NAME)]
        const [radio, nextRadio] = [first.getByRole('radio'), next.getByRole('radio')]
        const folder = first.locator('[data-part="root"]')
        await check(radio, 'the first project is the default').toBeChecked()
        expect(await cut(folder), 'its folder is cut').toBe(true)
        expect(await cut(next.locator('[data-part="root"]')), 'and the next one’s').toBe(true)

        // The pointer's path is as before: a press on the radio lays nothing.
        await radio.click()
        await check(radio).toBeFocused()
        await check(whole, 'a press lays nothing').toBeHidden()

        await page.keyboard.press('Shift+Tab')
        await check(radio, 'Shift+Tab leaves the group').not.toBeFocused()
        await page.keyboard.press('Tab')
        await check(radio, 'Tab comes back onto the default').toBeFocused()
        await check(whole, 'its cut folder whole, at once').toBeVisible()
        await check(whole).toHaveText(rootOf(FIRST_NAME))
        const told = await focusedNode(page)
        // Chrome joins the folder's start and its last folder, two boxes, with a space, as it
        // joins any two: what is heard is every letter of the folder once, in its order.
        expect(
          { ...told, description: unspaced(told.description) },
          'named by the project, described by its folder, once each',
        ).toEqual({ role: 'radio', name: FIRST_NAME, description: unspaced(rootOf(FIRST_NAME)) })
        await page.screenshot({ path: info.outputPath(`space-${lang}-${width}.png`) })

        await widen(dialog, true)
        await check.poll(() => cut(folder), 'whole in a wide window').toBe(false)
        await check(whole, 'a width that leaves it whole takes it down').toBeHidden()
        await check(radio, 'with focus still on the radio').toBeFocused()
        await widen(dialog, false)
        await check.poll(() => cut(folder)).toBe(true)
        await check(whole, 'one that cuts it lays it again').toHaveText(rootOf(FIRST_NAME))

        await page.keyboard.press('ArrowDown')
        await check(nextRadio, '↓ goes to the next radio').toBeFocused()
        await check(whole, 'which lays its folder whole').toHaveText(rootOf(NEXT_NAME))
        await page.keyboard.press('Escape')
        await check(whole, 'Escape takes the words down').toBeHidden()
        await check(nextRadio, 'and leaves focus on the radio').toBeFocused()
        await check(dialog, 'and the window open').toBeVisible()
        await record(info, `space radio ${lang} ${width}`, { told })
      })

      test("focus on an option's radio lays the cut excerpt its label holds", async ({
        page,
      }, info) => {
        const { radio, excerpt } = await openForm(page, lang, width, 900)
        const whole = wholeText(page)
        await check(excerpt(KEEP)).toHaveCount(1)
        await check(excerpt(MOVE)).toHaveCount(1)
        await check(excerpt(LEAVE), 'an option with no description has none').toHaveCount(0)
        expect(await cut(excerpt(KEEP)), 'the first excerpt is cut').toBe(true)
        expect(await cut(excerpt(MOVE)), 'and the second').toBe(true)
        const heard = await radio(KEEP).ariaSnapshot()

        // The pointer rests on the excerpt and lays it, as before.
        await excerpt(KEEP).hover()
        await check(whole, 'the pointer resting on it lays it').toHaveText(plain(KEEP_TEXT))
        await page.mouse.move(0, 0)
        await check(whole).toBeHidden()

        await radio(KEEP).focus()
        await page.keyboard.press('Tab')
        await check(radio(KEEP), 'Tab goes on to the row’s toggle').not.toBeFocused()
        await page.keyboard.press('Shift+Tab')
        await check(radio(KEEP), 'Shift+Tab comes back onto the radio').toBeFocused()
        await check(whole, 'its cut excerpt whole, at once').toHaveText(plain(KEEP_TEXT))
        const told = await focusedNode(page)
        expect(told, 'named by its label alone, described by none of the excerpt').toEqual({
          role: 'radio',
          name: KEEP,
          description: null,
        })
        expect(await radio(KEEP).ariaSnapshot(), 'heard as before').toBe(heard)
        await page.screenshot({ path: info.outputPath(`option-${lang}-${width}.png`) })

        await page.keyboard.press('ArrowDown')
        await check(radio(MOVE), '↓ goes to the next option').toBeFocused()
        await check(whole, 'which lays its excerpt whole').toHaveText(plain(MOVE_TEXT))
        await page.keyboard.press('ArrowDown')
        await check(radio(LEAVE), '↓ to the option with no description').toBeFocused()
        await check(whole, 'lays none').toBeHidden()
        await page.keyboard.press('ArrowUp')
        await check(whole, '↑ back lays the excerpt again').toHaveText(plain(MOVE_TEXT))
        await page.keyboard.press('Escape')
        await check(whole, 'Escape takes the words down').toBeHidden()
        await check(radio(MOVE), 'and leaves focus on the radio').toBeFocused()

        // A press on a radio lays nothing.
        await radio(KEEP).click()
        await check(radio(KEEP)).toBeChecked()
        await check(whole, 'a press lays nothing').toBeHidden()
        await record(info, `option radio ${lang} ${width}`, { heard, told })
      })
    })

/** Where the focused radio and the whole words stand, and which stand past the window's edges. */
async function inWindow(page: Page, focused: Locator) {
  const boxes = { radio: await boxOf(focused), whole: await boxOf(wholeText(page)) }
  const room = await page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
    sideways: document.documentElement.scrollWidth > window.innerWidth,
  }))
  const outside = Object.entries(boxes)
    .filter(
      ([, box]) =>
        box.left < 0 || box.top < 0 || box.right > room.width || box.bottom > room.height,
    )
    .map(([part]) => part)
  return { ...boxes, room, outside }
}

for (const lang of ['en', 'ru'] as const)
  for (const width of [390, 320])
    test.describe(`in ${lang} at ${width}px`, () => {
      test.use({ locale: lang === 'ru' ? 'ru-RU' : 'en-US' })

      test("focus on a project's radio breaks nothing", async ({ page }, info) => {
        const { row, rootOf } = await openProjects(page, lang, width, 844)
        const radio = row(FIRST_NAME).getByRole('radio')
        await radio.focus()
        await page.keyboard.press('Shift+Tab')
        await page.keyboard.press('Tab')
        await check(radio).toBeFocused()
        await check(wholeText(page)).toHaveText(rootOf(FIRST_NAME))
        const seen = await inWindow(page, radio)
        await page.screenshot({ path: info.outputPath(`space-${lang}-${width}.png`) })
        await record(info, `space radio ${lang} ${width}`, seen)
        expect.soft(seen.room.sideways, 'no sideways scroll').toBe(false)
        expect.soft(seen.outside, 'the radio and the whole words in the window').toEqual([])
      })

      test("focus on an option's radio breaks nothing", async ({ page }, info) => {
        const { radio } = await openForm(page, lang, width, 844)
        await radio(KEEP).focus()
        await page.keyboard.press('Tab')
        await page.keyboard.press('Shift+Tab')
        await check(radio(KEEP)).toBeFocused()
        await check(wholeText(page)).toHaveText(plain(KEEP_TEXT))
        const seen = await inWindow(page, radio(KEEP))
        await page.screenshot({ path: info.outputPath(`option-${lang}-${width}.png`) })
        await record(info, `option radio ${lang} ${width}`, seen)
        expect.soft(seen.room.sideways, 'no sideways scroll').toBe(false)
        expect.soft(seen.outside, 'the radio and the whole words in the window').toEqual([])
      })
    })
