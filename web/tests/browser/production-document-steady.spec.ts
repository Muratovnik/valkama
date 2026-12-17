import { expect } from '@playwright/test'
import type { Locator, Page, Request } from '@playwright/test'

import { aCardAsking, HUB_TITLE, LINK, linkIn } from './documentBackend.ts'
import { paneOf } from './documentFocusMoves.ts'
import { test } from './test.ts'

/**
 * What lies under a document as it arrives and leaves, as the screen draws it: the built app,
 * filmed frame by frame while the document moves. The strip the film reads is the part of the
 * main screen no surface ever reaches at this width.
 *
 * The dimming may move only one way, and only by what the layer on top adds: down as a
 * document arrives and back up to where it stood as it leaves. A jump the other way is what a
 * reader sees as the screen blinking, and no class or property says it happened, because each
 * layer's own fade is correct and only the sum of them is not.
 */

/** A document stands this wide at each width here, flush with the window's right edge. */
const DOCUMENT_WIDTH = 720

/** The rounding a frame can differ by from the one before with nothing moving, in 0-255. */
const STILL = 0.25

/** Enough frames to have seen the fade under way, of the sixteen or so it takes at 60 a second. */
const FEWEST_FRAMES = 4

// A rail which moves above the workspace only shares the top corner
// with its former position. Read the full strip for a stationary rail.
type Strip = number | { height: number; width: number }

/** Mean luminance of the same exposed part of the window in each frame. */
async function brightness(page: Page, images: readonly string[], strip: Strip) {
  const reader = await page.context().newPage()
  const lit = await reader.evaluate(
    async (given) => {
      const canvas = document.createElement('canvas')
      const context = canvas.getContext('2d', { willReadFrequently: true })
      const each: number[] = []
      for (const image of given.images) {
        const response = await fetch(`data:image/png;base64,${image}`)
        const bitmap = await createImageBitmap(await response.blob())
        canvas.width = bitmap.width
        canvas.height = bitmap.height
        context?.drawImage(bitmap, 0, 0)
        const area =
          typeof given.strip === 'number'
            ? { width: given.strip, height: bitmap.height }
            : given.strip
        const { data } = context?.getImageData(0, 0, area.width, area.height) ?? { data: [] }
        let sum = 0
        for (let at = 0; at < data.length; at += 4)
          sum +=
            0.2126 * (data[at] ?? 0) + 0.7152 * (data[at + 1] ?? 0) + 0.0722 * (data[at + 2] ?? 0)
        each.push(sum / (data.length / 4))
      }
      return each
    },
    { images, strip },
  )
  await reader.close()
  return lit
}

/** The strip as it stands, with nothing moving. */
async function still(page: Page, strip: Strip) {
  await page.waitForFunction(() =>
    document.getAnimations().every(({ playState }) => playState !== 'running'),
  )
  const shot = await page.screenshot()
  const [lit = 0] = await brightness(page, [shot.toString('base64')], strip)
  return lit
}

/** Each frame of `action`, oldest first, as the mean luminance of the strip it shows. */
async function filmed(page: Page, strip: Strip, action: () => Promise<unknown>) {
  const session = await page.context().newCDPSession(page)
  const frames: { at: number; data: string }[] = []
  session.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    frames.push({ at: metadata.timestamp ?? 0, data })
    void session.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
  })
  await session.send('Page.startScreencast', { format: 'png' })
  await action()
  await page.waitForFunction(() =>
    document.getAnimations().every(({ playState }) => playState !== 'running'),
  )
  await session.send('Page.stopScreencast')
  await session.detach()
  const images = frames.toSorted((a, b) => a.at - b.at).map(({ data }) => data)
  return brightness(page, images, strip)
}

/** The frames that moved against `direction`: a step down where it must only rise, or up. */
const against = (film: readonly number[], direction: 'down' | 'up') =>
  film.flatMap((value, index) => {
    const before = film[index - 1] ?? value
    const step = direction === 'down' ? value - before : before - value
    return step > STILL ? [{ frame: index, from: before, to: value }] : []
  })

/**
 * What must not happen to the main screen while `action` runs: an element of it mounted or
 * taken away, a change in where it stands, or a read of anything but the document.
 */
async function mainScreenHoldsThrough(
  page: Page,
  action: () => Promise<unknown>,
  screen = { stage: '.module-stage', shell: '.app-shell' },
) {
  const reads: string[] = []
  const heard = (request: Request) => {
    const { pathname } = new URL(request.url())
    // The presence heartbeat records which surface has focus without reloading the screen.
    if (request.method() === 'POST' && pathname === '/api/alerts/presence') return
    if (pathname.startsWith('/api/') && !pathname.startsWith('/api/documents/'))
      reads.push(pathname)
  }
  page.on('request', heard)
  await page.evaluate((selectors) => {
    const stage = document.querySelector(selectors.stage)
    const shell = document.querySelector(selectors.shell)
    if (!stage || !shell) throw new Error('No main screen')
    const place = () => JSON.stringify(stage.getBoundingClientRect())
    const first = place()
    const watch = { boxes: new Set([first]), mutated: 0, running: true, stage }
    new MutationObserver((records) => {
      watch.mutated += records.length
    }).observe(shell, { childList: true, subtree: true })
    const tick = () => {
      watch.boxes.add(place())
      if (watch.running) requestAnimationFrame(tick)
    }
    tick()
    Object.assign(window, { held: watch })
  }, screen)
  await action()
  const held = await page.evaluate((selector) => {
    const { held: watch } = window as unknown as {
      held: { boxes: Set<string>; mutated: number; running: boolean; stage: Element }
    }
    watch.running = false
    return {
      boxes: watch.boxes.size,
      mutated: watch.mutated,
      same: watch.stage === document.querySelector(selector),
    }
  }, screen.stage)
  page.off('request', heard)
  expect(held).toEqual({ boxes: 1, mutated: 0, same: true })
  expect(reads).toEqual([])
}

/** A document opened from `link` and closed again, twice, with the film read each way. */
async function openAndCloseSteadily(page: Page, link: Locator) {
  const viewer = page.locator('.document-drawer')
  await link.scrollIntoViewIfNeeded()
  // Left of the surface the link is on and of where the document will stand.
  const surface = await page.locator('.overlay-surface').first().boundingBox()
  const window = page.viewportSize()?.width ?? 0
  const strip = Math.min(surface?.x ?? 0, window - DOCUMENT_WIDTH)
  const before = await still(page, strip)
  for (const round of [1, 2]) {
    await mainScreenHoldsThrough(page, async () => {
      const arriving = await filmed(page, strip, async () => {
        await link.click()
        await expect(viewer).toHaveCSS('transform', 'none')
      })
      expect(arriving.length, `round ${round}`).toBeGreaterThanOrEqual(FEWEST_FRAMES)
      expect
        .soft(against(arriving, 'down'), `round ${round}: it rose as a document arrived`)
        .toEqual([])

      const leaving = await filmed(page, strip, async () => {
        await page.keyboard.press('Escape')
        await expect(viewer).toHaveCount(0)
      })
      expect(leaving.length, `round ${round}`).toBeGreaterThanOrEqual(FEWEST_FRAMES)
      expect
        .soft(against(leaving, 'up'), `round ${round}: it fell as the document left`)
        .toEqual([])

      // It comes back to where it stood.
      expect(Math.abs((await still(page, strip)) - before)).toBeLessThanOrEqual(STILL)
    })
  }
}

/** A card opened beside the board at `width`, the rail folded to its icons first if asked. */
async function cardBesideBoard(page: Page, width: number, folded: boolean) {
  // The rail folds from its own edge, which a wide window shows beside the pair.
  await page.setViewportSize({ width: folded ? 1280 : width, height: 800 })
  // Opening the card remembers it as the place to come back to, 400ms later. That write is the
  // opening's, so it lands before the document's open and close are watched for reads.
  const remembered = page.waitForRequest(
    (request) =>
      request.method() === 'POST' &&
      new URL(request.url()).pathname === '/api/platform/ui-prefs' &&
      (request.postData() ?? '').includes('"resource_ref"'),
  )
  const opened = await aCardAsking(page, `Read \`${LINK}\` first.`)
  await remembered
  if (folded) {
    await page.getByRole('separator', { name: 'Navigation width' }).press('Enter')
    await page.setViewportSize({ width, height: 800 })
  }
  return opened
}

for (const { width, folded } of [
  { width: 800, folded: false },
  { width: 800, folded: true },
  { width: 1000, folded: false },
  { width: 1280, folded: false },
]) {
  // At 800 an expanded rail leaves two panes too little room. The board and its
  // replacement document share one group, so closing the document keeps the split.
  // Folded to its icons the rail fits beside both panes.
  const moves = width === 800 && !folded
  const rail = '[data-navigation="side"]'
  // The current navigation entry may change. The gutter to its left never does; where the
  // navigation moves, only the corner it has in both places is read.
  const strip = moves ? { width: 8, height: 48 } : 8
  const standing = moves
    ? { stage: '.app-shell', shell: '.app-brand' }
    : { stage: rail, shell: rail }
  const paired = moves ? 'top' : 'side'
  const mode = folded ? 'folded' : 'expanded'

  test(`at ${width} with navigation ${mode}, from a card: the screen never dims and the same card comes back`, async ({
    page,
  }) => {
    const { drawer } = await cardBesideBoard(page, width, folded)
    const link = linkIn(drawer, LINK)
    const { pane, target } = paneOf(page)
    const navigation = page.locator('[data-navigation]')
    await expect(navigation).toHaveAttribute('data-navigation', paired)
    await link.scrollIntoViewIfNeeded()
    await drawer.evaluate((card: HTMLElement) => {
      card.dataset.heldCard = ''
    })
    const before = await still(page, strip)
    for (const round of [1, 2]) {
      await mainScreenHoldsThrough(
        page,
        async () => {
          const arriving = await filmed(page, strip, async () => {
            await link.click()
            await expect(target).toBeFocused()
            await expect(navigation).toHaveAttribute('data-navigation', paired)
            await expect(drawer).toBeVisible()
            await expect(page.locator('.workspace-grip')).toBeVisible()
          })
          const open = await still(page, strip)
          const leaving = await filmed(page, strip, async () => {
            await page.keyboard.press('Escape')
            await expect(pane).toHaveCount(0)
            await expect(link).toBeFocused()
            await expect(navigation).toHaveAttribute('data-navigation', paired)
            await expect(page.getByRole('separator', { name: /Left pane width/u })).toBeVisible()
            await expect(page.getByRole('combobox', { name: 'Filter work' })).toBeVisible()
          })
          await expect(drawer).toHaveAttribute('data-held-card', '')
          // Switching tabs has no fade. Even a single painted frame must match both endpoints.
          expect(arriving.length, `round ${round}`).toBeGreaterThan(0)
          expect(leaving.length, `round ${round}`).toBeGreaterThan(0)
          const film = [...arriving, open, ...leaving, await still(page, strip)]
          expect(film.filter((lit) => Math.abs(lit - before) > STILL)).toEqual([])
        },
        standing,
      )
    }
  })
}

test('from the questions waiting for an answer, with no card: the screen dims one way and comes back', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1000, height: 800 })
  const { drawer } = await aCardAsking(page, `Read \`${LINK}\` first.`)
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
  await page.getByRole('button', { name: /^Needs my answer/u }).click()
  const hub = page.getByRole('dialog', { name: HUB_TITLE })
  await expect(hub).toBeVisible()
  await openAndCloseSteadily(page, linkIn(hub, LINK))
  await expect(hub).toBeVisible()
})
