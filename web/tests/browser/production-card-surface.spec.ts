import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { parsePlatformRoute, serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { CARD } from './agentsUsagePage.ts'
import { installBackend } from './backend.ts'
import { largeChainHere, serve, showChain } from './chainFixtures.ts'
import { clickDrawerScrim, framesOfLeaving, openDetail, scrim, xOf } from './drawerScrim.ts'
import { blockedWorkItem, spaceScope, workItemRef } from './planningFixtures.ts'
import { test } from './test.ts'
import { paneCommand, visibleCard } from './workspacePage.ts'
import { pairOnWideScreen } from './workspacePlacement.ts'

const BOARD = serializePlatformRoute({ module_id: 'planning', scope: spaceScope })

const tabs = (page: Page) => page.getByRole('tablist', { name: 'Open tabs' }).getByRole('tab')
const closeTab = (page: Page) =>
  page.getByRole('button', { name: `Close ${workItemRef.reference}` })

for (const width of [1440, 390]) {
  test(`a link opens another tab and Escape restores the original card at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await installBackend(page)
    await page.goto(CARD)
    const card = visibleCard(page)
    await card.getByRole('tab', { name: /Relations/iu }).click()
    const source = card.locator(`.link-open[data-open-reference="${blockedWorkItem.reference}"]`)
    await card.evaluate((node) => {
      node.dataset.firstSurface = ''
    })
    await source.click()
    await expect(card.locator('.head-reference')).toHaveText(blockedWorkItem.reference)
    await expect(tabs(page)).toHaveCount(3)
    await expect(page.locator('[data-workspace-card]')).toHaveCount(2)
    await expect(scrim(page)).toHaveCount(0)
    await expect
      .poll(() => card.evaluate((node) => node.contains(document.activeElement)))
      .toBe(true)
    await page.keyboard.press('Escape')
    await expect(card).toHaveAttribute('data-first-surface', '')
    await expect(source).toBeFocused()
    await expect(tabs(page)).toHaveCount(2)
    await closeTab(page).click()
    await expect(page.locator('[data-workspace-card]')).toHaveCount(0)
    await expect(tabs(page)).toHaveCount(1)
  })
}

test('closing a card guards its draft, switching to a linked card keeps it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  await page.goto(CARD)
  const drawer = visibleCard(page)
  const strip = drawer.locator('.confirm-strip')
  const comment = drawer.getByRole('textbox', { name: 'Comment', exact: true })
  await comment.fill('Half a thought')
  await expect(drawer).toHaveCSS('transform', 'none')
  await drawer.evaluate((node) => {
    node.dataset.firstSurface = ''
  })

  const keep = async () => {
    await expect(strip).toContainText('Unsaved changes will be lost: comment')
    await strip.getByRole('button', { name: 'Keep editing', exact: true }).click()
    await expect(strip).toHaveCount(0)
    await expect(comment).toHaveValue('Half a thought')
  }
  await page.keyboard.press('Escape')
  await keep()
  await closeTab(page).click()
  await keep()
  await expect(drawer.getByRole('button', { name: 'Close', exact: true })).toHaveCount(0)
  await drawer.getByRole('tab', { name: /Relations/iu }).click()
  await drawer.locator(`.link-open[data-open-reference="${blockedWorkItem.reference}"]`).click()
  await expect(drawer.locator('.head-reference')).toHaveText(blockedWorkItem.reference)
  await expect(page.locator('.confirm-strip')).toHaveCount(0)
  await expect(comment).toHaveValue('')
  await page.goBack()
  await expect(drawer).toHaveAttribute('data-first-surface', '')
  await expect(drawer.getByRole('tab', { name: /Relations/iu })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await drawer.getByRole('tab', { name: 'Overview', exact: true }).click()
  await expect(comment).toHaveValue('Half a thought')
  await closeTab(page).click()
  await strip.getByRole('button', { name: 'Discard', exact: true }).click()
  await expect(page.locator('[data-first-surface]')).toHaveCount(0)
  await expect(drawer.locator('.head-reference')).toHaveText(blockedWorkItem.reference)
  await expect(comment).toHaveValue('')
})

async function handOver(page: Page, route: string) {
  await page.evaluate(
    (to) => (window as unknown as { handOver(to: string): void }).handOver(to),
    route,
  )
}
async function openFromBoard(page: Page, width: number) {
  await page.setViewportSize({ width, height: 900 })
  await installBackend(page)
  await page.addInitScript(() => {
    const heard: ((route: string) => void)[] = []
    Object.assign(window, {
      handOver: (route: string) => {
        for (const listener of heard) listener(route)
      },
      valkamaDesktop: { onOpenRoute: (listener: (route: string) => void) => heard.push(listener) },
    })
  })
  await page.goto(BOARD)
  const opener = page.locator('.work-item-column[data-state="dev"] .tile-open').first()
  await opener.click()

  const drawer = visibleCard(page)
  await expect(drawer.locator('.head-reference')).toHaveText(workItemRef.reference)
  await pairOnWideScreen(page)
  await expect(opener).toBeVisible({ visible: width === 1440 })
  await expect(scrim(page)).toHaveCount(0)
  return { drawer, opener }
}

for (const width of [1440, 390]) {
  for (const { way, leave, remaining } of [
    {
      way: 'Close',
      leave: (page: Page) => closeTab(page).click(),
      remaining: 0,
    },
    { way: 'Escape', leave: (page: Page) => page.keyboard.press('Escape'), remaining: 0 },
    { way: 'browser Back', leave: (page: Page) => page.goBack(), remaining: 1 },
    { way: 'a route to the board', leave: (page: Page) => handOver(page, BOARD), remaining: 1 },
  ]) {
    const visibleCards = width === 1440 ? remaining : 0

    test(`${way} gives focus back to the tile at ${width}px`, async ({ page }) => {
      const { drawer, opener } = await openFromBoard(page, width)
      // Arranging a tab leaves focus on its strip. Read the card before leaving it.
      await drawer.getByRole('textbox', { name: 'Comment', exact: true }).focus()
      await leave(page)
      await expect(opener).toBeFocused()
      await expect(drawer).toHaveCount(visibleCards)
      await expect(page.locator('[data-workspace-card]')).toHaveCount(remaining)
      await expect(tabs(page)).toHaveCount(remaining + 1)
      expect(parsePlatformRoute(page.url()).entity).toBeUndefined()
    })
  }
}

const WAYS_OUT = [
  {
    way: 'Close',
    narrow: true,
    leave: (page: Page) => page.locator('.drawer-frame-close').click(),
  },
  { way: 'Escape', narrow: true, leave: (page: Page) => page.keyboard.press('Escape') },
  { way: 'the scrim', narrow: false, leave: clickDrawerScrim },
  { way: 'browser Back', narrow: true, leave: (page: Page) => page.goBack() },
]

for (const width of [1440, 390]) {
  for (const { way, leave } of WAYS_OUT.filter(({ narrow }) => narrow || width > 620)) {
    test(`${way} slides the surface out, fades the scrim and gives focus back at ${width}px`, async ({
      page,
    }) => {
      const { drawer, opener, openX } = await openDetail(page, width)
      const frames = await framesOfLeaving(page, drawer, () => leave(page))
      // Frames on the way, not just a start and an end: it left by moving.
      expect(frames.filter(({ x }) => x > openX + 1 && x < width - 1).length).toBeGreaterThan(5)
      expect(frames.filter(({ scrim }) => scrim > 0.02 && scrim < 0.98).length).toBeGreaterThan(5)
      expect(frames.every(({ x }, index) => x >= (frames[index - 1]?.x ?? 0))).toBe(true)
      // What leaves is the card that was there, not an empty panel.
      expect(frames.every(({ held }) => held)).toBe(true)
      await expect(scrim(page)).toHaveCount(0)
      await expect(opener).toBeFocused()
    })
  }
}

test('under reduced motion the surface and the scrim are gone at once', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const width = 1440
  const { drawer, opener, openX } = await openDetail(page, width)
  const frames = await framesOfLeaving(page, drawer, () =>
    drawer.locator('.drawer-frame-close').click(),
  )
  // The sampler can see the final CSS values before Vue removes the host.
  expect(frames).toEqual(
    frames.filter(({ x, scrim }) => (x === openX && scrim === 1) || (x === width && scrim === 0)),
  )
  await expect(opener).toBeFocused()
})

/**
 * The leave is held half way while the presses land, so they land in it however slow the
 * machine is: the host goes on the Transition's own timer, and on a busy machine 0.6 s of
 * it ran out between two presses, the first of which then opened the card again.
 */
test('a press while the surface leaves lands on nothing, and the first one after it reaches the page', async ({
  page,
}) => {
  await page.clock.install()
  const { drawer, opener, openX } = await openDetail(page, 1440)
  // Long enough that the timer cannot end the leave before the clock is stopped below.
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--duration-surface', '30s')
  })
  await drawer.locator('.drawer-frame-close').click()
  await expect.poll(() => xOf(drawer)).toBeGreaterThan(openX + 20)
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000)
  await page.evaluate(() => {
    for (const moving of document.getAnimations()) moving.pause()
  })

  // On the scrim over the bar that opened it, and on what is still on screen of the panel.
  const bar = await opener.boundingBox()
  await page.mouse.click((bar?.x ?? 0) + 10, (bar?.y ?? 0) + 10)
  const edge = await xOf(drawer)
  await page.mouse.click(edge + 60, 400)
  await expect(drawer).toHaveCount(1)
  await page.clock.runFor(30_001)
  await page.clock.resume()
  await page.evaluate(() => {
    document.documentElement.style.setProperty('--duration-surface', '0.6s')
  })
  await expect(scrim(page)).toHaveCount(0)
  await expect(drawer).toHaveCount(0)
  await expect(opener).toBeFocused()

  await page.mouse.click((bar?.x ?? 0) + 10, (bar?.y ?? 0) + 10)
  await expect(
    page.getByRole('dialog', { name: 'Details: model-b' }).locator('[data-detail="value"]'),
  ).toBeVisible()
})

test('a double click on Close opens nothing under it, and focus goes back', async ({ page }) => {
  const { drawer, opener } = await openDetail(page, 1440)
  const close = await drawer.locator('.drawer-frame-close').boundingBox()
  const menus = page.locator('[role="listbox"], [role="menu"]')
  const standing = await menus.count()
  await page.mouse.dblclick(
    (close?.x ?? 0) + (close?.width ?? 0) / 2,
    (close?.y ?? 0) + (close?.height ?? 0) / 2,
    { delay: 20 },
  )
  await expect(scrim(page)).toHaveCount(0)
  await expect(menus).toHaveCount(standing)
  await expect(opener).toBeFocused()
})

test('a double click on the scrim over a bar leaves its details closed', async ({ page }) => {
  const { drawer, opener } = await openDetail(page, 1440)
  const bar = await opener.boundingBox()
  await page.mouse.dblclick((bar?.x ?? 0) + 10, (bar?.y ?? 0) + 10, { delay: 20 })
  await expect(scrim(page)).toHaveCount(0)
  await expect(drawer).toHaveCount(0)
  expect(parsePlatformRoute(page.url()).state?.detail).toBeUndefined()
  await expect(opener).toBeFocused()
})

test('a card routed to again after closing stands on one surface', async ({ page }) => {
  const { drawer, opener } = await openFromBoard(page, 1440)
  await paneCommand(page, 'Show one pane')
  await expect(opener).toBeHidden()
  const openX = await xOf(drawer)
  await closeTab(page).click()
  await handOver(page, CARD)
  await expect(drawer.locator('.head-reference')).toHaveText(workItemRef.reference)
  await expect(page.locator('[data-workspace-card]')).toHaveCount(1)
  await expect(drawer).toHaveCSS('transform', 'none')
  expect(await xOf(drawer)).toBe(openX)
  await expect(scrim(page)).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(opener).toBeVisible()
  await expect(page.locator('[data-workspace-card]')).toHaveCount(0)
})

test('a route out of Work keeps its card hidden and releases the page', async ({ page }) => {
  const { drawer } = await openFromBoard(page, 1440)
  await handOver(page, serializePlatformRoute({ module_id: 'settings', scope: spaceScope }))
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible()
  await expect(drawer).toHaveCount(0)
  await expect(page.locator('[data-workspace-card]')).toHaveCount(1)
  await expect(scrim(page)).toHaveCount(0)
  expect(await page.evaluate(() => document.body.style.overflow)).not.toBe('hidden')
  await tabs(page).filter({ hasText: workItemRef.reference }).click()
  await expect(drawer.locator('.head-reference')).toHaveText(workItemRef.reference)
})

/** What stood where on each frame `act` took, and for a few frames after it. */
async function framesOfHead(
  page: Page,
  act: (waitForPaint: () => Promise<void>) => Promise<unknown>,
) {
  const sampler = await page.evaluateHandle(() => {
    const frames: {
      facts: boolean
      name: string | null
      reference: number | null
      tabs: number | null
      waiting: boolean
    }[] = []
    let running = true
    const sample = () => {
      if (!running) return
      // What was painted: a part held at no opacity stands nowhere to the reader.
      // eslint-disable-next-line unicorn/consistent-function-scoping -- this runs in the page
      const shown = (selector: string) => {
        const node = document.querySelector(`[data-workspace-card]:not([inert] *) ${selector}`)
        return node?.checkVisibility({ opacityProperty: true }) ? node : null
      }
      frames.push({
        facts: shown('.card-facts-block') !== null,
        name: shown('.drawer-frame-name')?.textContent ?? null,
        reference: shown('.head-reference')?.getBoundingClientRect().x ?? null,
        tabs: shown('.drawer-frame-tabs')?.getBoundingClientRect().y ?? null,
        waiting: shown('[data-part="wait-mark"]') !== null,
      })
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
    return {
      paintedWaits: () => frames.filter((frame) => frame.waiting).length,
      stop: () =>
        new Promise<typeof frames>((done) => {
          let left = 12
          const count = () => {
            left -= 1
            if (left > 0) {
              requestAnimationFrame(count)
              return
            }
            running = false
            done(frames)
          }
          requestAnimationFrame(count)
        }),
    }
  })
  await act(async () => {
    await expect
      .poll(() => sampler.evaluate((running) => running.paintedWaits()))
      .toBeGreaterThan(5)
  })
  return sampler.evaluate((running) => running.stop())
}

const placesOf = (values: (number | null)[]) => [
  ...new Set(values.filter((value) => value !== null).map((value) => Math.round(value))),
]

async function framesOfLink(page: Page, slow: boolean) {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  await page.goto(CARD)
  const drawer = visibleCard(page)
  await expect(drawer.locator('.card-facts')).toBeVisible()
  await drawer.getByRole('tab', { name: /Relations/iu }).click()
  const left = await drawer.locator('.drawer-frame-name').textContent()
  const hold: { release?: () => void } = {}
  const answer = new Promise<void>((resolve) => {
    hold.release = resolve
  })
  if (slow)
    await page.route('**/api/modules/planning/work-item?*', async (route) => {
      await answer
      await route.fallback()
    })
  const waiting = drawer.locator('[data-part="wait-mark"]')
  const frames = await framesOfHead(page, async (waitForPaint) => {
    await drawer.locator(`.link-open[data-open-reference="${blockedWorkItem.reference}"]`).click()
    if (slow) {
      await waitForPaint()
      hold.release?.()
    }
    await expect(drawer.locator('.head-reference')).toHaveText(blockedWorkItem.reference)
    await expect(drawer.locator('.card-facts')).toBeVisible()
    await expect(waiting).toHaveCount(0)
  })
  const first = frames.findIndex(({ name }) => name !== left)
  expect(first).toBeGreaterThanOrEqual(0)
  return frames.slice(first)
}
for (const slow of [false, true]) {
  test(`the linked card head stays in place on a ${slow ? 'slow' : 'fast'} read`, async ({
    page,
  }) => {
    const frames = await framesOfLink(page, slow)
    expect(frames.length).toBeGreaterThan(0)
    // The title the space knows stands from the first frame; what the record adds comes once.
    expect([...new Set(frames.map(({ name }) => name))]).toEqual([blockedWorkItem.title])
    const facts = frames.map((frame) => frame.facts)
    expect(facts.slice(facts.indexOf(true))).not.toContain(false)
    expect(placesOf(frames.map(({ tabs }) => tabs))).toHaveLength(1)
    expect(placesOf(frames.map(({ reference }) => reference))).toHaveLength(1)
    expect(frames.some(({ waiting }) => waiting)).toBe(slow)
  })
}

test('a slow read shows the linked card’s number over the outline of the rest', async ({
  page,
}) => {
  const frames = await framesOfLink(page, true)
  const waiting = frames.filter((frame) => frame.waiting)
  expect(waiting.length).toBeGreaterThan(5)
  expect(
    waiting.every(({ tabs, reference, facts }) => tabs === null && reference !== null && !facts),
  ).toBe(true)
})

test('Back to a card read far down shows it at that place and at no other first', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await installBackend(page)
  await serve(page, largeChainHere())
  await page.goto(CARD)
  await showChain(page)
  const drawer = visibleCard(page)
  const group = drawer.locator('section.chain-group[aria-label="Triage"]')
  await expect(drawer).toHaveCSS('transform', 'none')
  await group.locator('.chain-more').click()
  const row = group.locator('.chain-row').nth(20)
  await row.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  // Past a frame, for a stuck element's place is worked out as the frame is drawn.
  await drawer.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  )
  const stuck = await drawer.locator('.drawer-frame-tabs').boundingBox()
  const left = await drawer.locator('.drawer-frame-name').textContent()
  await row.focus()
  await page.keyboard.press('Enter')
  await expect(tabs(page)).toHaveCount(3)
  await expect(row).toBeHidden()
  const frames = await framesOfHead(page, async () => {
    await page.keyboard.press('Escape')
    await expect(row).toBeFocused()
  })
  const next = frames.filter(({ name }) => name === left)
  expect(placesOf(next.map(({ tabs }) => tabs))).toEqual([Math.round(stuck?.y ?? 0)])
})
