/**
 * A cut text that nothing presses, reached from the keyboard, in the real app over the browser
 * double. The oracle is the requirement (`DESIGN.md`, Hints): a text whose hint is its cut words
 * whole and which is no control is a Tab stop while it is cut, and focus a key brings to it shows
 * its whole words at once, as a control's are shown; while it stands whole it is no stop. The
 * case is the scope's words beside a section's heading (`SectionScope`): a long space name is cut
 * at the end of their second line, and before, Tab went from the heading's «ⓘ» past them to the
 * section's choice, so a keyboard reader who sees never read the name.
 *
 * At 1440 and 1024 pixels, in both languages: before any key the words are no stop; Tab from the
 * «ⓘ» stands on them and lays their whole words over them, Tab goes on to the choice and takes the
 * words down, Shift+Tab comes back and lays them again and goes on back to the «ⓘ»; a width that
 * leaves them whole takes their words down with focus still on them, and one that cuts them lays
 * the words again; Escape takes the words down and leaves focus on them. A reader hears the row as
 * before the walk, the words once. A press on the words gives focus where it gave it before any
 * key, and a short name that stands whole is passed by Tab, from the «ⓘ» to the choice. At a
 * phone's 390 and 320 only that nothing breaks: the focused words and their whole words in sight
 * and in the window, and no sideways scroll. Each run prints what it measured.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { task, value } from '../fixtures/analytics.ts'
import type { TimedStretch } from '../fixtures/analytics.ts'
import { openPanel, record, serve } from './analyticsPage.ts'
import { boxOf, quietPoint, wholeText } from './hintFramesPage.ts'
import { projectId, shellSpaceFor, spaceRef, spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'

test.use({ actionTimeout: 10_000 })
const check = expect.configure({ timeout: 10_000 })

const SHORT = 'Main'
/**
 * 194 characters, near the 200 a space's name may hold: cut at the end of the words'
 * second line at 1440 pixels and narrower, and whole at 2560.
 */
const LONG =
  'Warehouse Movement Monitoring, Mission Planning, Ground Station Work, Flight Software Review, Payload Scheduling, Launch Window Analysis, Orbit Determination and Spare Parts Logistics for Fleets'

const SPACE_WORD = { en: 'space', ru: 'пространство' }

/** An hour of one task on Wednesday under one model, in the project the double holds. */
const WORLD: TimedStretch[] = [
  {
    at: new Date(2026, 10, 11, 9),
    group: {
      work_item: task(2, 'Two'),
      model: value('model-b'),
      project: { id: projectId, unknown: false },
    },
    spend: { seconds: 3600, tokens: 2000, cost: 2 },
  },
]

/** The models' section, whose heading row ends in a choice after the scope's words. */
async function openModels(page: Page, locale: 'en' | 'ru', name: string) {
  await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
  await serve(page, WORLD, false, { contextSpaces: [{ ...shellSpaceFor(spaceRef), name }] })
  await openPanel(
    page,
    serializePlatformRoute({ module_id: 'analytics', scope: spaceScope, state: { by: 'model' } }),
  )
  const head = page.locator('.analytics-panel [data-level="section"] > [data-level-head]').first()
  const parts = {
    head,
    words: head.locator('[data-part="scope"]'),
    about: head.locator('[aria-label][aria-controls]'),
    choice: head.locator('[data-level-actions]'),
  }
  await check(parts.words).toHaveText(`${SPACE_WORD[locale]} ${name}`)
  await check(parts.choice).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  return parts
}

type Parts = Awaited<ReturnType<typeof openModels>>

/** Whether the words hold more lines than they show, as their clamp cuts them. */
const cut = (words: Locator) =>
  words.evaluate((element) => element.scrollHeight > element.clientHeight + 1)

/** What has focus, said by its part or its tag and class, for comparing two presses. */
const focusedOne = (page: Page) =>
  page.evaluate(() => {
    const element = document.activeElement as HTMLElement | null
    return !element || element === document.body
      ? 'body'
      : (element.dataset.part ?? `${element.tagName.toLowerCase()}.${element.className}`)
  })

/** What the browser tells assistive technology of the focused element: its role and its name. */
async function focusedNode(page: Page) {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Accessibility.enable')
  const { result } = await cdp.send('Runtime.evaluate', { expression: 'document.activeElement' })
  const { nodes } = await cdp.send('Accessibility.getPartialAXTree', {
    objectId: result.objectId,
    fetchRelatives: false,
  })
  await cdp.detach()
  const [node] = nodes
  return { role: node?.role?.value ?? null, name: node?.name?.value ?? null }
}

/** Whether focus stands inside `locator`'s element. */
const focusIn = (locator: Locator) =>
  locator.evaluate((element) => element.contains(document.activeElement))

for (const locale of ['en', 'ru'] as const)
  for (const width of [1440, 1024])
    test(`in ${locale} at ${width}px, Tab stands on a cut name beside a section's heading and shows it whole`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 900 })
      const { head, words, about, choice } = await openModels(page, locale, LONG)
      const whole = wholeText(page)
      const said = `${SPACE_WORD[locale]} ${LONG}`
      expect(await cut(words), 'the long words are cut').toBe(true)
      expect(await words.getAttribute('tabindex'), 'no stop before any key').toBeNull()
      const heard = await head.ariaSnapshot()

      // A press before any key gives focus somewhere: the same place as a press after the walk.
      await words.click()
      const pressedBefore = await focusedOne(page)
      const quiet = await quietPoint(page.locator('.analytics-panel'))
      await page.mouse.move(quiet.x, quiet.y)
      await check(whole, 'nothing the pointer raised stays up').toBeHidden()

      await about.focus()
      await page.keyboard.press('Tab')
      await check(words, 'Tab from the «ⓘ» stands on the words').toBeFocused()
      await check(whole, 'their whole words at once').toBeVisible()
      await check(whole).toHaveText(said)
      expect(await head.ariaSnapshot(), 'heard as before the walk').toBe(heard)
      const told = await focusedNode(page)
      await page.screenshot({ path: info.outputPath(`focused-${locale}-${width}.png`) })

      await page.keyboard.press('Tab')
      expect(await focusIn(choice), 'Tab goes on to the choice').toBe(true)
      await check(whole, 'and takes the words down').toBeHidden()
      await page.keyboard.press('Shift+Tab')
      await check(words, 'Shift+Tab comes back').toBeFocused()
      await check(whole).toHaveText(said)
      await page.keyboard.press('Shift+Tab')
      await check(about, 'and goes on back to the «ⓘ»').toBeFocused()
      await page.keyboard.press('Tab')
      await check(words).toBeFocused()

      await page.setViewportSize({ width: 2560, height: 900 })
      await check.poll(() => cut(words), 'whole at 2560px').toBe(false)
      await check(whole, 'a width that leaves them whole takes their words down').toBeHidden()
      await check(words, 'with focus still on them').toBeFocused()
      await page.setViewportSize({ width, height: 900 })
      await check.poll(() => cut(words)).toBe(true)
      await check(whole, 'one that cuts them lays the words again').toHaveText(said)

      await page.keyboard.press('Escape')
      await check(whole, 'Escape takes the words down').toBeHidden()
      await check(words, 'and leaves focus on them').toBeFocused()

      await words.click()
      expect(await focusedOne(page), 'a press gives focus where it gave it before').toBe(
        pressedBefore,
      )
      expect(await words.getAttribute('tabindex'), 'a press ends the walk').toBeNull()

      const shortParts = await openModels(page, locale, SHORT)
      expect(await cut(shortParts.words), 'the short words whole').toBe(false)
      await shortParts.about.focus()
      await page.keyboard.press('Tab')
      expect(await focusIn(shortParts.choice), 'Tab passes whole words by').toBe(true)
      expect(await shortParts.words.getAttribute('tabindex')).toBeNull()
      await record(info, `cut reach ${locale} ${width}`, { pressedBefore, heard, told })
    })

/**
 * Where the focused words and their whole words stand, and which of them stand past the window's
 * edges, out of sight.
 */
async function inWindow(page: Page, { words }: Parts) {
  const boxes = { words: await boxOf(words), whole: await boxOf(wholeText(page)) }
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

for (const locale of ['en', 'ru'] as const)
  for (const width of [390, 320])
    test(`in ${locale} at ${width}px, Tab on a cut name beside a section's heading breaks nothing`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 900 })
      const parts = await openModels(page, locale, LONG)
      expect(await cut(parts.words), 'the long words are cut').toBe(true)
      await parts.about.focus()
      await page.keyboard.press('Tab')
      await check(parts.words).toBeFocused()
      await check(wholeText(page)).toHaveText(`${SPACE_WORD[locale]} ${LONG}`)
      const seen = await inWindow(page, parts)
      await page.screenshot({ path: info.outputPath(`focused-${locale}-${width}.png`) })
      await record(info, `cut reach ${locale} ${width}`, seen)
      expect.soft(seen.room.sideways, 'no sideways scroll').toBe(false)
      expect.soft(seen.outside, 'the words and their whole words in the window').toEqual([])
    })
