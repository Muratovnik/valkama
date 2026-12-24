/**
 * How a conversation's row is drawn in the left panel, measured on every row of a busy frame: the
 * signs stand in one column on the middle of their names, the words start at one edge whether a
 * row has a sign or not, a fact that does not fit goes out of sight whole, a keyboard's ring is
 * whole, the menu comes up over the end of the second line and moves nothing, a finger reaches a
 * phone's rows and menus, and a forced palette draws the row on show in its own pair.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import { NAV_WIDTH_STORAGE_KEY } from '@/shared/lib/shellLayout.ts'

import { busyFrame, liveRow, liveSession } from '../support/liveFrame.ts'
import { installBackend } from './backend.ts'
import { settled } from './documentBeside.ts'
import {
  conversationsButton,
  conversationSheet,
  installLiveStreams,
  nothingRinged,
  sessionRow,
  taskRow,
} from './liveWorkPage.ts'
import { globalScope, identity, spaceScope, workItemRef } from './planningFixtures.ts'
import { expectOnTheMiddle, signOffsets } from './signMeasures.ts'
import { test } from './test.ts'
import { visibleCard } from './workspacePage.ts'

const SETTINGS = serializePlatformRoute({ module_id: 'settings', scope: globalScope })
const ROWS = '[data-nav-conversation]'
const DONE = identity(303)
const ASKS = identity(304)

/** Eleven tasks no session is behind, three sessions of the first space and one of none. */
const ROW_COUNT = 15

/** Every state a row draws: at work, asking, answered, silent, held, pinned and waiting. */
function everyState() {
  const frame = busyFrame()
  const done = liveSession(DONE, {
    title: 'Compare these two reports and follow up on their differences before publishing',
  })
  const asks = liveSession(ASKS, {
    title: 'Rename the export',
    asks: true,
    wait_reason: 'question',
  })
  frame.spaces[0].sessions.push(done, asks)
  return { ...frame, turns: { [DONE]: { state: 'waiting' as const, since: done.since } } }
}

/** The panel on Settings at a width of the window and of its own, every row in the list. */
async function open(page: Page, width: number, rail = 260) {
  await page.setViewportSize({ width, height: 900 })
  await page.addInitScript(
    ([key, value]) => localStorage.setItem(key, value),
    [NAV_WIDTH_STORAGE_KEY, String(rail)],
  )
  await installBackend(page)
  const streams = await installLiveStreams(page)
  await page.goto(SETTINGS)
  await expect.poll(() => streams.open()).toHaveLength(1)
  const frame = everyState()
  await streams.live(frame)
  if (width <= 760) {
    await conversationsButton(page).click()
    await settled(conversationSheet(page))
  }
  await page
    .locator('[data-nav-conversations]')
    .getByRole('button', { name: /^(?:\d+ more|Ещё \d+)$/u })
    .click()
  await page.evaluate(() => document.fonts.ready)
  await page.mouse.move(width - 2, 2)
  await expect(page.locator(ROWS)).toHaveCount(ROW_COUNT)
}

/** Every row's sign, name and line as they stand, and how far each is cut. */
const rowBoxes = (page: Page) =>
  page.locator(ROWS).evaluateAll((rows) =>
    rows.map((row) => {
      const title = row.querySelector<HTMLElement>('[data-part="title"]')
      const line = row.querySelector<HTMLElement>('[data-part="line"]')
      const sign = row.querySelector<SVGElement>('.session-sign')
      if (!title || !line) throw new Error('a row without a name or a line')
      for (const animation of sign?.getAnimations() ?? []) {
        // A square's bounds grow while it turns, so a turning sign is measured at rest.
        animation.pause()
        animation.currentTime = 0
      }
      const own = row.getBoundingClientRect()
      const box = sign?.getBoundingClientRect()
      const under = line.getBoundingClientRect()
      const parts = [...line.children].filter((part) => part.getClientRects().length > 0)
      return {
        key: (row as HTMLElement).dataset.navConversation,
        title: title.getBoundingClientRect().left,
        line: under.left,
        sign:
          box && sign
            ? {
                kind: [...sign.classList].find((name) => name.startsWith('session-sign-')) ?? '',
                size: [box.width, box.height],
                middle: box.left + box.width / 2 - own.left,
              }
            : null,
        // What stands on the line, whole or cut with a hint that says it, and nothing half drawn.
        faults: parts.flatMap((part) => {
          const at = part.getBoundingClientRect()
          if (at.top >= under.bottom - 1) return []
          const words = part.textContent?.trim() ?? ''
          const cut =
            part.scrollWidth > part.clientWidth + 1 && getComputedStyle(part).display !== 'inline'
          const said = (part as HTMLElement).dataset.tooltip?.includes(words)
          return [
            ...(at.right > under.right + 0.5 ? [`${words} runs past the line`] : []),
            ...(cut && (getComputedStyle(part).textOverflow !== 'ellipsis' || !said)
              ? [`${words} is cut and nothing says it`]
              : []),
          ]
        }),
        shown: parts.filter((part) => part.getBoundingClientRect().top < under.bottom - 1).length,
      }
    }),
  )

for (const { width, rail } of [
  { width: 1280, rail: 288 },
  { width: 390, rail: 260 },
])
  test(`the signs stand in one column on their names, and every word at one edge, at ${width}`, async ({
    page,
  }) => {
    await open(page, width, rail)
    const boxes = await rowBoxes(page)
    expect(boxes).toHaveLength(ROW_COUNT)
    const [first] = boxes
    for (const { key, line, title } of boxes) {
      expect(Math.abs(title - first.title), `${key}: the name`).toBeLessThan(0.5)
      expect(Math.abs(line - title), `${key}: the line under it`).toBeLessThan(0.5)
    }
    const signed = boxes.flatMap(({ key, sign }) => (sign ? [{ key, ...sign }] : []))
    // A sign is of what goes on or waits for the reader; the held and the silent have none.
    expect(new Set(signed.map((sign) => sign.kind))).toEqual(
      new Set(['session-sign-working', 'session-sign-asks', 'session-sign-waiting']),
    )
    expect(signed.length).toBeLessThan(boxes.length)
    for (const { key, middle, size } of signed) {
      expect(size, `${key}: the sign's box`).toEqual([14, 14])
      expect(Math.abs(middle - signed[0].middle), `${key}: the column`).toBeLessThanOrEqual(0.5)
    }
    expectOnTheMiddle(
      await signOffsets(page.locator(ROWS), [['.session-sign', '[data-part="title"]']]),
      signed.length,
    )
  })

for (const locale of ['en-US', 'ru-RU'] as const)
  test.describe(`the line under the name, ${locale}`, () => {
    test.use({ locale })
    for (const rail of [200, 260, 480])
      test(`says each fact whole or keeps it out of sight at ${rail}`, async ({ page }) => {
        await open(page, 1280, rail)
        const boxes = await rowBoxes(page)
        expect(boxes).toHaveLength(ROW_COUNT)
        expect(
          boxes.flatMap(({ faults, key }) => faults.map((fault) => `${key}: ${fault}`)),
        ).toEqual([])
        // Every row says something under its name.
        expect(boxes.filter(({ shown }) => shown === 0).map(({ key }) => key)).toEqual([])
      })
  })

/** Whatever lies over a point of the focused row's ring, above what opens it, and draws there. */
function overTheRing(page: Page) {
  return page.evaluate((rows) => {
    const name = document.activeElement
    const row = name?.closest(rows)
    if (!name?.matches(':focus-visible') || !row) return ['no focused row']
    const { bottom, left, right, top } = row.getBoundingClientRect()
    const across = [0.1, 0.3, 0.5, 0.7, 0.9].map((part) => left + (right - left) * part)
    const down = [0.25, 0.5, 0.75].map((part) => top + (bottom - top) * part)
    // One pixel inside each side: the middle of a two-pixel ring drawn two pixels in.
    const points = [
      ...across.map((x) => [x, top + 1]),
      ...across.map((x) => [x, bottom - 1]),
      ...down.map((y) => [left + 1, y]),
      ...down.map((y) => [right - 1, y]),
    ]
    // A forced palette keeps a ground's alpha, so a clear ground reads as any colour at 0.
    const clear = /^transparent$|,\s*0\)$/u
    const drawn: string[] = []
    for (const [x, y] of points) {
      const stack = document.elementsFromPoint(x, y)
      if (!stack.includes(name)) {
        drawn.push(`the ring is out of reach at ${Math.round(x)},${Math.round(y)}`)
        continue
      }
      for (const node of stack.slice(0, stack.indexOf(name))) {
        const style = getComputedStyle(node)
        if (!clear.test(style.backgroundColor) || node instanceof SVGElement)
          drawn.push(`${node.getAttribute('class')} at ${Math.round(x)},${Math.round(y)}`)
      }
    }
    return drawn
  }, ROWS)
}

test('a conversation’s row is as tall as a task’s', async ({ page }) => {
  await open(page, 1280)
  const heights = await page
    .locator(ROWS)
    .evaluateAll((rows) => rows.map((row) => Math.round(row.getBoundingClientRect().height)))
  expect(heights).toHaveLength(ROW_COUNT)
  expect(new Set(heights).size, JSON.stringify(heights)).toBe(1)
})

/** Tab through the list, two stops to a row: what opens it, then its menu. */
async function ringsAlongTheList(page: Page) {
  await page.getByRole('button', { name: 'Find a conversation or its task', exact: true }).focus()
  const seen: string[] = []
  const covered: Record<string, string[]> = {}
  for (let press = 0; press < ROW_COUNT * 2; press += 1) {
    await page.keyboard.press('Tab')
    const key = await page.evaluate((rows) => {
      const active = document.activeElement
      const row = active?.closest<HTMLElement>(rows)
      return active?.hasAttribute('aria-haspopup') ? '' : (row?.dataset.navConversation ?? 'out')
    }, ROWS)
    if (key === '') continue
    seen.push(key)
    const drawn = await overTheRing(page)
    if (drawn.length > 0) covered[key] = drawn
  }
  return { covered, seen }
}

test('nothing in the panel is ringed before the keyboard reaches it', async ({ page }) => {
  await open(page, 1280)
  await expect(page.locator(ROWS)).toHaveCount(ROW_COUNT)
  expect(await nothingRinged(page, '.app-nav')).toEqual([])
  await page.getByRole('button', { name: 'Find a conversation or its task', exact: true }).focus()
  await page.keyboard.press('Tab')
  expect(await nothingRinged(page, '.app-nav')).toHaveLength(1)
})

for (const forcedColors of ['none', 'active'] as const)
  test(`a keyboard’s ring is whole on every row it reaches, forced colours ${forcedColors}`, async ({
    page,
  }) => {
    await page.emulateMedia({ forcedColors })
    await open(page, 1280)
    const { covered, seen } = await ringsAlongTheList(page)
    expect(seen).not.toContain('out')
    expect(new Set(seen).size).toBe(ROW_COUNT)
    expect(covered).toEqual({})
  })

/** Where every row's name and line stand. */
const wordBoxes = (page: Page) =>
  page.locator(ROWS).evaluateAll((rows) =>
    rows.map((row) =>
      ['[data-part="title"]', '[data-part="line"]'].map((part) => {
        const { bottom, left, right, top } =
          row.querySelector(part)?.getBoundingClientRect() ?? new DOMRect()
        return [left, top, right, bottom].map((side) => Math.round(side * 10) / 10).join(' ')
      }),
    ),
  )

/**
 * How far a row's menu reaches over the letters of its name. Its target is taller than the line
 * it lies over, and may reach the name's box, but not the letters.
 */
const overTheLetters = (row: Locator) =>
  row.evaluate((node) => {
    const name = node.querySelector('[data-part="title"]')
    const action = node.querySelector('[aria-haspopup="menu"]')?.getBoundingClientRect()
    const canvas = document.createElement('canvas').getContext('2d')
    if (!name || !action || !canvas) return Number.NaN
    const words = document.createRange()
    words.selectNodeContents(name)
    const { fontFamily, fontSize, fontWeight } = getComputedStyle(name)
    canvas.font = `${fontWeight} ${fontSize} ${fontFamily}`
    const letters = canvas.measureText('gjpqy')
    const under = letters.fontBoundingBoxDescent - letters.actualBoundingBoxDescent
    return Math.max(0, words.getBoundingClientRect().bottom - under - action.top - 0.5)
  })

/** Brings each row's menu up under the pointer: which rows' words moved, and what it covers. */
async function menusUnderThePointer(page: Page) {
  const moved: (string | null)[] = []
  const over: Record<string, number> = {}
  for (const row of await page.locator(ROWS).all()) {
    await row.scrollIntoViewIfNeeded()
    const key = (await row.getAttribute('data-nav-conversation')) ?? ''
    const before = await wordBoxes(page)
    await row.hover()
    const menu = row.locator('[aria-haspopup="menu"]')
    await expect
      .poll(() => menu.evaluate((node) => node.checkVisibility({ opacityProperty: true })))
      .toBe(true)
    if (String(await wordBoxes(page)) !== String(before)) moved.push(key)
    over[key] = await overTheLetters(row)
  }
  return { moved, over }
}

test('the menu comes up over the end of the second line, off the name, and moves nothing', async ({
  page,
}) => {
  await open(page, 1280, 200)
  const { moved, over } = await menusUnderThePointer(page)
  expect(moved).toEqual([])
  expect(Object.keys(over)).toHaveLength(ROW_COUNT)
  // The names are cut here, so what is asked of them was asked of cut ones, each in an ellipsis.
  const cut = await page
    .locator('[data-part="title"]')
    .evaluateAll((names) =>
      names
        .filter((name) => name.scrollWidth > name.clientWidth)
        .map((name) => getComputedStyle(name).textOverflow),
    )
  expect(cut.length).toBeGreaterThan(1)
  expect(new Set(cut)).toEqual(new Set(['ellipsis']))
  expect(over).toEqual(Object.fromEntries(Object.keys(over).map((key) => [key, 0])))
})

test.describe('where a finger presses', () => {
  test.use({ hasTouch: true, isMobile: true })

  test('the menu stands beside the words, and a finger reaches rows and menus, at 390', async ({
    page,
  }) => {
    await open(page, 390)
    const measured = await page.locator(ROWS).evaluateAll((rows) =>
      rows.map((row) => {
        const menu = row.querySelector('[aria-haspopup="menu"]')
        const [box, words, action] = [
          row,
          row.querySelector('[data-part="title"]') ?? row,
          menu ?? row,
        ].map((node) => node.getBoundingClientRect())
        row.scrollIntoView({ block: 'center' })
        const at = (menu ?? row).getBoundingClientRect()
        const [x, y] = [at.left + at.width / 2, at.top + at.height / 2]
        // A target reaches past what is drawn of it (`reach.css`): 44px across and down.
        const reached = [
          [x - 21, y],
          [x + 21, y],
          [x, y - 21],
          [x, y + 21],
        ].every(([left, top]) => menu?.contains(document.elementFromPoint(left, top)))
        return {
          key: (row as HTMLElement).dataset.navConversation,
          fits: box.height >= 44 && reached,
          beside: words.right <= action.left + 0.5 && action.right <= box.right + 0.5,
          stands: menu?.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
        }
      }),
    )
    expect(measured).toHaveLength(ROW_COUNT)
    expect(measured.filter(({ beside, fits, stands }) => !beside || !fits || !stands)).toEqual([])
  })
})

test('a forced palette draws the signs in its text and the row on show in its own pair', async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: 'active' })
  await installBackend(page)
  const streams = await installLiveStreams(page)
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      entity: planningWorkItemEntity(workItemRef),
    }),
  )
  await expect(visibleCard(page)).toBeVisible()
  const frame = busyFrame()
  frame.spaces[0].rows.push(liveRow(workItemRef.reference, { state: 'working', agents: 1 }))
  await streams.live(frame)
  const current = taskRow(page, workItemRef.reference)
  await expect(current.locator('[aria-current="page"]')).toHaveCount(1)
  const inks = await page
    .locator(ROWS)
    .filter({ hasNot: page.locator('[aria-current]') })
    .locator('.session-sign')
    .evaluateAll((nodes) => [
      getComputedStyle(document.body).color,
      ...nodes.map((node) => getComputedStyle(node).color),
    ])
  expect(inks.length).toBeGreaterThan(2)
  expect(new Set(inks).size).toBe(1)
  const seen = await current.evaluate((row) => {
    // What the palette's pair resolves to here, read off a probe the palette leaves alone.
    const probe = document.createElement('span')
    probe.style.cssText = 'color: HighlightText; background: Highlight; forced-color-adjust: none'
    document.body.append(probe)
    const { backgroundColor, color } = getComputedStyle(probe)
    const pair = { ground: backgroundColor, ink: color }
    probe.remove()
    return {
      pair,
      ground: getComputedStyle(row).backgroundColor,
      inks: ['[data-part="title"]', '[data-part="line"]', '.session-sign'].map((part) => {
        const node = row.querySelector(part)
        return [part, node && getComputedStyle(node).color]
      }),
    }
  })
  expect(seen.ground).toBe(seen.pair.ground)
  expect(seen.inks).toEqual([
    ['[data-part="title"]', seen.pair.ink],
    ['[data-part="line"]', seen.pair.ink],
    ['.session-sign', seen.pair.ink],
  ])
})

const running = (page: Page) =>
  page
    .locator(`${ROWS} .session-sign`)
    .evaluateAll(
      (signs) =>
        signs
          .flatMap((sign) => sign.getAnimations())
          .filter((animation) => animation.playState === 'running').length,
    )

test('the sign of work turns, and reduced motion holds every one still', async ({ page }) => {
  await open(page, 1280)
  await expect(sessionRow(page, identity(101)).locator('.session-sign-working')).toBeVisible()
  await expect.poll(() => running(page)).toBeGreaterThan(0)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect.poll(() => running(page)).toBe(0)
  await expect(page.locator('.session-sign-working')).not.toHaveCount(0)
})
