/**
 * How the app moves (`DESIGN.md`, «Motion»): a part a press opens comes in for the quick time and
 * takes a press from its first frame, one a key opens stands at once, a dropped tile is carried to
 * its place, and an overlay goes sooner than it came. Under a preference for less motion each of
 * them stands where it ends in the first frame that draws it.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { recordOf } from './boardBackend.ts'
import type { Brief } from './boardFixtures.ts'
import { drag, openBoard, serve } from './boardPage.ts'
import { motionsEnded } from './frames.ts'
import { brief, longRead, stateOf } from './longSpace.ts'
import { spaceScope } from './planningFixtures.ts'
import { spaceAnswer } from './servedAnswers.ts'
import { test } from './test.ts'

interface Frame {
  opacity: number
  /** How far the part stands from where it ends, in either direction. */
  x: number
  y: number
}
type Watched = Window & { motionFrames?: Promise<Frame[]> }

/** Notes each frame of `selector` from the one that first draws it, until it stands still. */
const watchFrames = (page: Page, selector: string) =>
  page.evaluate((match) => {
    ;(window as Watched).motionFrames = new Promise((resolve) => {
      const seen: Frame[] = []
      let still = 0
      const look = () => {
        const node = document.querySelector(match)
        const box = node?.checkVisibility() ? node.getBoundingClientRect() : null
        if (node && box && box.top > -100) {
          seen.push({ opacity: Number(getComputedStyle(node).opacity), x: box.left, y: box.top })
          still = node.getAnimations().length ? 0 : still + 1
        }
        if (still < 6) requestAnimationFrame(look)
        else {
          const end = seen.at(-1) ?? { x: 0, y: 0 }
          resolve(seen.map(({ opacity, x, y }) => ({ opacity, x: x - end.x, y: y - end.y })))
        }
      }
      requestAnimationFrame(look)
    })
  }, selector)

const framesOf = async (page: Page) =>
  (await page.evaluate(() => (window as Watched).motionFrames)) ?? []

/** Frames in which the part is not yet what it ends as. */
const onTheWay = (frames: Frame[]) =>
  frames.filter(({ opacity, x, y }) => opacity < 1 || Math.abs(x) > 0.5 || Math.abs(y) > 0.5)

const WIDTHS = [1440, 390]

async function board(page: Page, width = 1440) {
  await page.setViewportSize({ width, height: 900 })
  await installBackend(page)
  await serve(page)
  await openBoard(page, {})
}

const menuOf = (page: Page) => page.getByRole('main').or(page.locator('#main-content'))
const menuTrigger = (page: Page): Locator =>
  menuOf(page).locator('[aria-haspopup="menu"]:visible').first()

for (const width of WIDTHS)
  test(`a menu a press opens comes off its button at ${width}px`, async ({ page }) => {
    await board(page, width)
    await watchFrames(page, '[role="menu"]')
    await menuTrigger(page).click()
    const frames = await framesOf(page)
    expect(onTheWay(frames).length).toBeGreaterThan(1)
    expect(frames[0]?.opacity).toBeLessThan(0.5)
    // Off the button over it, by one small step and no more.
    expect(Math.min(...frames.map(({ y }) => y))).toBeLessThan(-1)
    expect(Math.min(...frames.map(({ y }) => y))).toBeGreaterThanOrEqual(-4.5)
    expect(frames.at(-1)?.opacity).toBe(1)
  })

test('a menu a key opens stands whole in its first frame', async ({ page }) => {
  await board(page)
  await menuTrigger(page).focus()
  await watchFrames(page, '[role="menu"]')
  await page.keyboard.press('Enter')
  const frames = await framesOf(page)
  expect(frames.length).toBeGreaterThan(3)
  expect(onTheWay(frames)).toEqual([])
})

test('under less motion a menu a press opens stands whole in its first frame', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await board(page)
  await watchFrames(page, '[role="menu"]')
  await menuTrigger(page).click()
  const frames = await framesOf(page)
  expect(frames.length).toBeGreaterThan(3)
  expect(onTheWay(frames)).toEqual([])
})

test('a menu takes the press that comes while it is still coming in', async ({ page }) => {
  await board(page)
  // Held at its very start, where a hand faster than the motion meets it.
  await page.addStyleTag({ content: '[data-arrive] { animation-play-state: paused !important; }' })
  await menuTrigger(page).click()
  const menu = page.getByRole('menu')
  await expect(menu).toHaveCSS('opacity', '0')
  const entry = menu.locator('[role^="menuitem"]').first()
  const reached = await entry.evaluate((node) => {
    const box = node.getBoundingClientRect()
    return node.contains(
      document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2),
    )
  })
  expect(reached).toBe(true)
})

/** Opens the menu and closes it before a frame is drawn, and says how many frames it stays. */
const framesAfterEarlyClose = (page: Page) =>
  menuTrigger(page).evaluate(async (trigger) => {
    const press = { bubbles: true, button: 0, pointerType: 'mouse' }
    trigger.dispatchEvent(new PointerEvent('pointerdown', press))
    trigger.dispatchEvent(new MouseEvent('click', press))
    // Drawn and placed by the tasks of this frame, its motion set and not yet begun.
    let menu = document.querySelector('[role="menu"][data-arrive]')
    while (!menu || getComputedStyle(menu).animationName === 'none') {
      await new Promise((done) => setTimeout(done))
      menu = document.querySelector('[role="menu"][data-arrive]')
    }
    menu.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }))
    let stayed = 0
    while (menu.isConnected) {
      stayed += 1
      await new Promise(requestAnimationFrame)
    }
    return stayed
  })

test('a menu closed before its motion begins goes at once', async ({ page }) => {
  await board(page)
  expect(await framesAfterEarlyClose(page)).toBeLessThanOrEqual(3)
})

/** A space whose board puts a tile moved to `todo` second of its column once it is read again. */
async function orderedBoard(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  const items = Array.from({ length: 300 }, (_, index) => brief(100 + index, stateOf(index)))
  await page.route('**/api/planning?*', (route) =>
    route.fulfill(spaceAnswer(new URL(route.request().url()).searchParams, longRead(items))),
  )
  await page.route('**/api/planning/work-item/transition', (route) => {
    const { id } = route.request().postDataJSON() as { id: string }
    const at = items.findIndex((item) => item.reference === id)
    const [item] = items.splice(at, 1)
    const moved = { ...item, state: stateOf(1), revision: item.revision + 1 }
    // After the first item of the space that stands in the same column.
    items.splice(items.findIndex((each) => each.state.key === 'todo') + 1, 0, moved)
    return route.fulfill({ json: recordOf(moved as Brief) })
  })
  await openBoard(page, {})
}

/** Drops the first tile of the first column low in the second and reads the tile's way from the release on. */
async function dropLow(page: Page) {
  const stack = (key: string) => page.locator(`ul[data-state="${key}"]`)
  const from = stack('backlog').locator('li[data-reference]').first()
  const reference = await from.getAttribute('data-reference')
  const selector = `ul[data-state="todo"] > [data-reference="${reference}"]`
  await page.evaluate((match) => {
    ;(window as Watched).motionFrames = new Promise((resolve) => {
      document.addEventListener(
        'mouseup',
        () => {
          const seen: Frame[] = []
          const until = performance.now() + 1200
          const look = () => {
            const box = document.querySelector(match)?.getBoundingClientRect()
            if (box) seen.push({ opacity: 1, x: box.left, y: box.top })
            if (performance.now() < until) requestAnimationFrame(look)
            else resolve(seen)
          }
          requestAnimationFrame(look)
        },
        { once: true, capture: true },
      )
    })
  }, selector)
  await drag(page, {
    from,
    to: stack('todo').locator('li[data-reference]').nth(4),
    where: 'bottom',
    level: true,
  })
  const frames = await framesOf(page)
  await expect(page.locator(selector)).toBeVisible()
  const order = await stack('todo')
    .locator('li[data-reference]')
    .evaluateAll((nodes) => nodes.map((node) => (node as HTMLElement).dataset.reference))
  expect(order[1]).toBe(reference)
  return frames
}

test('a dropped tile is carried to the place the order of work gives it', async ({
  page,
}, info) => {
  await orderedBoard(page)
  // Let go by a quick hand, while the tile is still on its way in from the column it left.
  await page.addStyleTag({ content: ':root { --duration-quick: 3s !important; }' })
  const frames = await dropLow(page)
  await info.attach('tile-way.json', {
    contentType: 'application/json',
    body: JSON.stringify(frames.map(({ y }) => Math.round(y))),
  })
  const end = frames.at(-1)?.y ?? Number.NaN
  // Seen between the edge of the column and its place, not only at either.
  const between = frames.filter(({ y }) => y > end + 1 && y < 900)
  expect(between.length).toBeGreaterThan(2)
  // Within its own column all the way.
  expect(new Set(frames.map(({ x }) => Math.round(x))).size).toBe(1)
})

test('under less motion a dropped tile stands in its place at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await orderedBoard(page)
  const frames = await dropLow(page)
  const end = frames.at(-1)?.y ?? Number.NaN
  expect(frames.length).toBeGreaterThan(3)
  // Where the drop is drawn first, the foot of the column, or in its place: nowhere between.
  expect(frames.filter(({ y }) => y > end + 1 && y < 900)).toEqual([])
})

/** The longest motion the open overlay runs as `act` is carried out, in ms. */
async function longestMotion(page: Page, phase: 'enter' | 'leave', act: () => Promise<void>) {
  const started = page.evaluate(
    (name) =>
      new Promise<number>((resolve) => {
        const look = () => {
          const host = document.querySelector(`.overlay-${name}-active`)
          const running = host?.getAnimations({ subtree: true }) ?? []
          const surfaces = running.filter(
            ({ effect }) =>
              effect instanceof KeyframeEffect && effect.target?.matches('.overlay-surface'),
          )
          if (surfaces.length)
            resolve(
              Math.max(...surfaces.map(({ effect }) => Number(effect?.getTiming().duration ?? 0))),
            )
          else requestAnimationFrame(look)
        }
        requestAnimationFrame(look)
      }),
    phase,
  )
  await act()
  return started
}

test('a dialog leaves in less time than it takes to come', async ({ page }) => {
  await board(page)
  const dialog = page.getByRole('dialog')
  const came = await longestMotion(page, 'enter', () => page.keyboard.press('Control+k'))
  await motionsEnded(dialog)
  const left = await longestMotion(page, 'leave', () => page.keyboard.press('Escape'))
  expect(came).toBe(240)
  expect(left).toBe(140)
  await expect(dialog).toHaveCount(0)
})

/** The diagnostics' check with technical details, on its page, and where what follows it stands. */
async function details(page: Page) {
  await page.setViewportSize({ width: 390, height: 900 })
  await installBackend(page)
  await page.goto(
    serializePlatformRoute({
      module_id: 'settings',
      scope: spaceScope,
      state: { section: 'diagnostics' },
    }),
  )
  const part = page.locator('.health-technical').first()
  const toggle = part.getByRole('button').first()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  const body = await toggle.getAttribute('aria-controls')
  return {
    height: () => part.evaluate((node) => node.getBoundingClientRect().height),
    body,
    toggle,
  }
}

test('what a disclosure opens takes its room at once and comes from under its line', async ({
  page,
}) => {
  const { body, height, toggle } = await details(page)
  const folded = await height()
  await page.addStyleTag({ content: '[data-arrive] { animation-play-state: paused !important; }' })
  await toggle.click()
  const part = page.locator(`[id="${body}"]`)
  await expect(part).toHaveCSS('opacity', '0')
  const held = await height()
  expect(held).toBeGreaterThan(folded)
  await page.addStyleTag({ content: '[data-arrive] { animation: none !important; }' })
  await expect(part).toHaveCSS('opacity', '1')
  expect(await height()).toBe(held)
})

test('under less motion what a disclosure opens stands whole in its first frame', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const { body, toggle } = await details(page)
  await watchFrames(page, `[id="${body}"]:not([hidden])`)
  await toggle.click()
  const frames = await framesOf(page)
  expect(frames.length).toBeGreaterThan(3)
  expect(onTheWay(frames)).toEqual([])
})
