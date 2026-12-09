/**
 * Focus a key brings onto a control shows every detail it holds, in reading order, on one surface
 * (`focusDetailsOf`), by the owner's decisions (DESIGN.md, Hints): a control that cuts none of its
 * words shows its details alone, in the tooltip; one that cuts words lays them as before, in place
 * and in their own type with the «›» between them, and its details directly under that line, on
 * the same surface; one that cuts words and holds no detail lays them as before and nothing more.
 * The pointer still raises one hint, that of the element under it. Before, focus on a control
 * showed none of the details inside it.
 *
 * At 1440, 1024 and 390 pixels, in both languages, on the harness page (`hintsJoinSurface.ts`):
 * each surface stands inside the window and the page does not scroll sideways. Each run prints
 * what it measured.
 */
import { expect } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'

import { record } from './analyticsPage.ts'
import { boxOf } from './hintFramesPage.ts'
import { JOIN_WORDS } from './hintsJoinWords.ts'
import { test } from './test.ts'

type Lang = keyof typeof JOIN_WORDS
type Box = Awaited<ReturnType<typeof boxOf>>

async function openSurface(page: Page, lang: Lang, width: number) {
  await page.setViewportSize({ width, height: 800 })
  await page.goto(`/tests/browser/harness.html?lang=${lang}&surface=hints-join`)
  const at = (name: string) => page.locator(`[data-case="${name}"]`)
  await expect(at('before')).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  return {
    at,
    // The tooltip, and a cut text's whole words with the details laid under them.
    hint: page.locator('.tooltip-hint'),
    whole: page.locator('.whole-text'),
    details: page.locator('[data-hint-details]'),
  }
}

/** Focus a key brings onto `control`: off it by Shift+Tab, and back onto it by Tab. */
async function tabOnto(page: Page, control: Locator) {
  await control.focus()
  await page.keyboard.press('Shift+Tab')
  await expect(control, 'off the control').not.toBeFocused()
  await page.keyboard.press('Tab')
  await expect(control, 'and back onto it by Tab').toBeFocused()
}

/** Whether every box stands inside the window, and whether the page scrolls sideways. */
async function inWindow(page: Page, info: TestInfo, name: string, boxes: readonly Box[]) {
  const room = await page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
    sideways: document.documentElement.scrollWidth > window.innerWidth,
  }))
  await record(info, name, { boxes, room })
  expect(boxes.length, 'a surface was measured').toBeGreaterThan(0)
  expect(room.sideways, 'no sideways scroll').toBe(false)
  for (const box of boxes)
    expect(
      box.left >= 0 && box.top >= 0 && box.right <= room.width && box.bottom <= room.height,
      `${JSON.stringify(box)} in the window`,
    ).toBe(true)
}

for (const lang of ['en', 'ru'] as const)
  for (const width of [1440, 1024, 390])
    test.describe(`in ${lang} at ${width}px`, () => {
      const words = JOIN_WORDS[lang]

      test('Tab onto a control that cuts nothing shows its details alone, in reading order', async ({
        page,
      }, info) => {
        const { at, hint, whole } = await openSurface(page, lang, width)
        await tabOnto(page, at('details'))
        const parts = hint.locator('[data-tooltip-part]')
        await expect(parts, 'its three details, each a part').toHaveCount(3)
        await expect(parts).toHaveText([words.pace, words.trend, words.mark])
        await expect(hint, 'on one surface').toHaveCount(1)
        await expect(whole, 'and no words laid').toHaveCount(0)
        await inWindow(page, info, `details ${lang} ${width}`, [await boxOf(hint)])
      })

      test('Tab onto a control that cuts its words lays them as before, its details under them', async ({
        page,
      }, info) => {
        const { at, details, hint, whole } = await openSurface(page, lang, width)
        await tabOnto(page, at('row'))
        await expect(whole, 'the goal, the mark and the title, whole').toHaveText(
          `${words.goal} › ${words.title}`,
        )
        const parts = details.locator('[data-hint-detail]')
        await expect(parts, 'the state’s detail under them').toHaveCount(1)
        await expect(parts).toHaveText([words.state])
        await expect(hint, 'and no second surface').toHaveCount(0)
        const [line, under] = [await boxOf(whole), await boxOf(details)]
        await record(info, `joined ${lang} ${width}`, { line, under })
        expect(
          Math.abs(under.top - (line.bottom - 1)),
          'directly under, rims on one line',
        ).toBeLessThan(0.5)
        expect(Math.abs(under.left - line.left), 'from the same edge').toBeLessThan(0.5)
        expect(Math.abs(under.right - line.right), 'to the same edge').toBeLessThan(0.5)
        await page.screenshot({ path: info.outputPath(`line-then-details-${lang}-${width}.png`) })
        await inWindow(page, info, `joined in the window ${lang} ${width}`, [line, under])

        await page.keyboard.press('Escape')
        await expect(whole, 'Escape takes the line down').toBeHidden()
        await expect(details, 'and the details with it').toHaveCount(0)
        await at('goal').hover()
        await expect(whole, 'the pointer on the goal lays the goal alone').toHaveText(words.goal)
        await expect(details, 'with no details').toHaveCount(0)
        const pointed = await boxOf(whole)
        expect(
          { left: pointed.left, top: pointed.top },
          'the key laid the line where the pointer lays it',
        ).toEqual({ left: line.left, top: line.top })
      })

      test('Tab onto a control that cuts its words and holds no detail lays the words alone', async ({
        page,
      }, info) => {
        const { at, details, hint, whole } = await openSurface(page, lang, width)
        await tabOnto(page, at('cut-only'))
        await expect(whole).toHaveText(words.cut)
        // The same selector finds the details under a line that has them (the case above).
        await expect(details, 'nothing under the line').toHaveCount(0)
        await expect(hint).toHaveCount(0)
        await inWindow(page, info, `line ${lang} ${width}`, [await boxOf(whole)])
      })

      test('the pointer raises the one hint of the element under it', async ({ page }) => {
        const { at, details, hint, whole } = await openSurface(page, lang, width)
        await at('trend').hover()
        await expect(hint, 'the trend’s detail alone').toHaveText(words.trend)
        await expect(hint.locator('[data-tooltip-part]'), 'in no parts').toHaveCount(0)
        await at('state').hover()
        await expect(hint, 'the state’s alone').toHaveText(words.state)
        await expect(whole, 'and no words laid').toHaveCount(0)
        await expect(details).toHaveCount(0)
      })
    })
