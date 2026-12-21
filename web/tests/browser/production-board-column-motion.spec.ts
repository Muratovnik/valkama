import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { boardRoute, sight } from './boardPage.ts'
import { serve, toggle, WORDS } from './columnFoldFixture.ts'
import { identity } from './planningFixtures.ts'
import { test } from './test.ts'

const board = (page: Page) => page.locator('[data-board-columns]')

type Frame = { focusInside: boolean; ground: string; width: number }
type ObservedBoard = Window & { columnFrames?: Promise<Frame[]> }

/** Read actual widths while the user's press eases toward its new endpoint. */
async function widthsAfterPress(
  page: Page,
  state: string,
  pressFold: () => Promise<void>,
  verifyGround = false,
) {
  const selector = `[data-column-track="${state}"]`
  const track = board(page).locator(selector)
  const width = () => track.evaluate((node) => node.getBoundingClientRect().width)
  const initial = await width()
  const ground = await track.evaluate((node) => getComputedStyle(node).backgroundColor)
  await page.evaluate(
    ({ selector, initial, ground }) => {
      ;(window as ObservedBoard).columnFrames = new Promise((resolve) => {
        const frames = [{ width: initial, ground, focusInside: true }]
        // Register before sending the real press. Listen in the capture phase
        // while the pressed control still belongs to the outgoing track.
        document.addEventListener(
          'click',
          () => {
            const sample = () => {
              const track = document.querySelector(selector)
              const moving = track?.closest('[data-board-columns]')
              const bounds = track?.getBoundingClientRect()
              const focus = document.activeElement?.getBoundingClientRect()
              if (track && bounds && focus)
                frames.push({
                  width: bounds.width,
                  ground: getComputedStyle(track).backgroundColor,
                  focusInside:
                    track?.contains(document.activeElement) === true &&
                    focus.left >= bounds.left - 1 &&
                    focus.right <= bounds.right + 1,
                })
              if (moving?.getAnimations().length) requestAnimationFrame(sample)
              else resolve(frames)
            }
            requestAnimationFrame(sample)
          },
          { once: true, capture: true },
        )
      })
    },
    { selector, initial, ground },
  )
  await pressFold()
  const frames = await page.evaluate(() => (window as ObservedBoard).columnFrames)
  expect(frames?.length ?? 0).toBeGreaterThan(2)
  expect(frames?.filter(({ focusInside }) => !focusInside)).toEqual([])
  if (verifyGround)
    expect(frames?.filter((frame) => frame.width > 40 && frame.ground !== ground)).toEqual([])
  return frames?.map((frame) => frame.width) ?? []
}

function foldAction(page: Page, group: string, fold: ReturnType<typeof toggle>) {
  return group === 'none' ? () => fold.click() : () => page.keyboard.press('Enter')
}

for (const [locale, width, group] of [
  ['ru', 390, 'none'],
  ['en', 720, 'stage'],
  ['ru', 1280, 'stage'],
] as const) {
  test(`unfold and fold traverse intermediate track widths (${locale}, ${width}px, ${group})`, async ({
    page,
  }, info) => {
    await serve(page, locale, width)
    await page.goto(boardRoute({ group }))
    const unfold = toggle(page, WORDS[locale].unfold)
    const fold = toggle(page, WORDS[locale].fold)
    await expect(unfold).toBeVisible()

    const shown = await widthsAfterPress(page, identity(951), () => unfold.click())
    await expect(fold).toBeFocused()
    const hidden = await widthsAfterPress(
      page,
      identity(951),
      foldAction(page, group, fold),
      group === 'none',
    )
    await expect(unfold).toBeFocused()

    expect(shown[0]).toBe(40)
    expect(shown.at(-1)).toBeGreaterThan(180)
    expect(shown.some((x) => 40 < x && x < (shown.at(-1) ?? 0) - 1)).toBe(true)
    expect(hidden[0]).toBeGreaterThan(180)
    expect(hidden.at(-1)).toBe(40)
    expect(hidden.some((x) => 40 < x && x < hidden[0] - 1)).toBe(true)
    await info.attach('track-widths.json', {
      contentType: 'application/json',
      body: JSON.stringify({ shown, hidden }),
    })
  })
}

test('a repeat click reverses a moving column and reduced motion settles immediately', async ({
  page,
}) => {
  await serve(page, 'en', 390)
  await page.goto(boardRoute())
  const unfold = toggle(page, WORDS.en.unfold)
  const fold = toggle(page, WORDS.en.fold)
  await expect(unfold).toBeVisible()
  await board(page).evaluate((element) => {
    // Hold the real transition partway through so a second pointer action races
    // the transition rather than Playwright's round trip to the browser.
    element.addEventListener(
      'click',
      () => {
        requestAnimationFrame(() => {
          const [animation] = element.getAnimations()
          const duration = animation?.effect?.getComputedTiming().duration
          if (!animation || typeof duration !== 'number') return
          animation.pause()
          animation.currentTime = duration / 3
        })
      },
      { once: true, capture: true },
    )
  })
  const animations = () =>
    board(page).evaluate((element) => element.getAnimations().map((a) => a.playState))
  await unfold.click()
  await expect.poll(animations).toEqual(['paused'])
  await expect(fold).toBeFocused()
  const width = await board(page)
    .locator(`[data-column-track="${identity(951)}"]`)
    .evaluate((element) => element.getBoundingClientRect().width)
  expect(width).toBeGreaterThan(40)
  expect(width).toBeLessThan(250)
  await fold.click()
  await expect(unfold).toBeFocused()
  await expect(unfold).toHaveAttribute('aria-expanded', 'false')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect.poll(animations).toEqual([])
  await page.keyboard.press('Enter')
  await expect(fold).toBeFocused()
  await expect
    .poll(() => sight(board(page), 'deferred'))
    .toMatchObject({ track: true, focus: true, end: 48 })
})
