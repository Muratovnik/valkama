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

const UNFOLDING = `[data-column-track="${identity(951)}"]`

/**
 * Unfolds the column, holds it partway, presses the fold and reads the column's width: as the
 * press found it, as the way back starts, partway along that way, and once it has ended by itself.
 * Each is read at a place of the motion's own time, so none depends on how fast a frame comes.
 */
async function reverseMidway(page: Page) {
  const unfold = toggle(page, WORDS.en.unfold)
  const fold = toggle(page, WORDS.en.fold)
  await expect(unfold).toBeVisible()
  const track = board(page).locator(UNFOLDING)
  const width = () => track.evaluate((element) => element.getBoundingClientRect().width)
  const animations = () =>
    board(page).evaluate((element) => element.getAnimations().map((a) => a.playState))
  /** Holds the motion the next press starts at `share` of its time, before a frame has passed. */
  const holdNext = (share: number) =>
    board(page).evaluate((element, at) => {
      element.addEventListener(
        'click',
        () => {
          requestAnimationFrame(() => {
            const [animation] = element.getAnimations()
            const duration = animation?.effect?.getComputedTiming().duration
            if (!animation || typeof duration !== 'number') return
            animation.pause()
            animation.currentTime = duration * at
          })
        },
        { once: true, capture: true },
      )
    }, share)

  await holdNext(1 / 3)
  await unfold.click()
  await expect.poll(animations).toEqual(['paused'])
  await expect(fold).toBeFocused()
  const held = await width()

  await holdNext(0)
  await fold.click()
  await expect(unfold).toBeFocused()
  await expect(unfold).toHaveAttribute('aria-expanded', 'false')
  await expect.poll(animations).toEqual(['paused'])
  const start = await width()
  await board(page).evaluate((element) => {
    const [animation] = element.getAnimations()
    const duration = animation?.effect?.getComputedTiming().duration
    if (!animation || typeof duration !== 'number') throw new Error('nothing moves back')
    animation.currentTime = duration / 3
  })
  const between = await width()
  await board(page).evaluate((element) => {
    for (const animation of element.getAnimations()) animation.play()
  })
  await expect.poll(animations).toEqual([])
  return { held, start, between, end: await width() }
}

/** What a press on a moving column got wrong: nothing for a way back from the width in sight. */
function reversalFaults({ held, start, between, end }: Awaited<ReturnType<typeof reverseMidway>>) {
  return [
    held > 40 && held < 250 ? '' : `not held partway: ${held}`,
    Math.abs(start - held) <= 1 ? '' : 'jumped as the way back started',
    between > 40 && between < held ? '' : 'did not move toward the fold',
    end === 40 ? '' : `ended at ${end}`,
  ].filter(Boolean)
}

test('a repeat click reverses a moving column from the width in sight', async ({ page }) => {
  await serve(page, 'en', 390)
  await page.goto(boardRoute())
  expect(reversalFaults(await reverseMidway(page))).toEqual([])

  const unfold = toggle(page, WORDS.en.unfold)
  const fold = toggle(page, WORDS.en.fold)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(unfold).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(fold).toBeFocused()
  expect(await board(page).evaluate((element) => element.getAnimations().length)).toBe(0)
  await expect
    .poll(() => sight(board(page), 'deferred'))
    .toMatchObject({ track: true, focus: true, end: 60 })
})

test('a way back that starts from the whole width is told from one that does not', async ({
  page,
}) => {
  // The control of the check above: the second motion alone starts from the unfolded width.
  await page.addInitScript(() => {
    const animate = Reflect.get(Element.prototype, 'animate') as Element['animate']
    let moves = 0
    Element.prototype.animate = function (keyframes, options) {
      const [property, values] = Object.entries(keyframes ?? {})[0] ?? []
      if (!this.matches('[data-board-columns]') || !property || !Array.isArray(values))
        return animate.call(this, keyframes, options)
      moves += 1
      const from = moves === 2 ? '318px' : String(values[0])
      return animate.call(this, { [property]: [from, String(values[1])] }, options)
    }
  })
  await serve(page, 'en', 390)
  await page.goto(boardRoute())
  expect(reversalFaults(await reverseMidway(page))).toContain('jumped as the way back started')
})
