/**
 * How the list of work going on now stands, measured rather than looked at: one grid
 * for the rows' signs and the quiet rows' fold, one x for the words whatever a row carries, controls as tall as their row, no ring
 * or edge on what the keyboard has not reached, a list that scrolls alone between a rail
 * head and foot that stay, and the phone's panel with its width, its rows and its focus.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { busyFrame, liveRow as frameRow, liveSpace } from '../support/liveFrame.ts'
import { installBackend } from './backend.ts'
import { settled } from './documentBeside.ts'
import {
  extraScrollers,
  headsHold,
  installLiveStreams,
  liveRow,
  nothingRinged,
  openFolds,
  titleOwnsTheLine,
} from './liveWorkPage.ts'
import { globalScope, spaceScope, workItemRef } from './planningFixtures.ts'
import { test } from './test.ts'

const SETTINGS = serializePlatformRoute({ module_id: 'settings', scope: globalScope })

/**
 * The busy frame, twenty more items at work under a third space and twelve spaces with nothing
 * in them: enough to scroll the queue, and the conversations beside it, which fold to a row each.
 */
function tallFrame() {
  const frame = busyFrame()
  const rows = Array.from({ length: 20 }, (_, index) =>
    frameRow(`ZED-${index + 1}`, { state: index % 2 ? 'waiting' : 'working', agents: index % 3 }),
  )
  frame.spaces.push(
    liveSpace('ZED', rows, { name: 'Long list' }),
    ...Array.from({ length: 12 }, (_, index) => liveSpace(`IDLE${index + 1}`, [])),
  )
  return frame
}

async function open(page: Page, viewport: { height: number; width: number }) {
  await page.setViewportSize(viewport)
  await installBackend(page)
  const streams = await installLiveStreams(page)
  await page.goto(SETTINGS)
  await expect.poll(() => streams.open()).toHaveLength(1)
  await streams.live(tallFrame())
  return streams
}

interface Measured {
  /** A row of the phone's panel on one line, its number before its title. */
  compact: boolean
  controls: number[]
  height: number
  lead: number
  /** A closed row on a phone: it has no lead column, so its number stands at its own x. */
  leadless: boolean
  reference: string
  words: number
}

/**
 * Every row of a list as its boxes stand: where its lead and its words start, how tall it is.
 * A fold counts as a row: its arrow stands in the lead's column and its words where the
 * titles start. A compact row's words start with its number.
 */
function measure(page: Page, within: string) {
  return page.locator(within).evaluate((root) =>
    [...root.querySelectorAll<HTMLElement>('.nav-row, .nav-fold-toggle')].map((row) => {
      const compact = row.classList.contains('nav-row-compact')
      const lead = row.querySelector('.nav-row-sign, .nav-fold-chevron')
      const box = lead?.getBoundingClientRect()
      const words = row.querySelector(
        compact ? '.nav-row-number' : '.nav-row-title, .nav-fold-words',
      )
      // The controls at the row's end; a session's row is itself a button, and no control.
      const controls = [...row.querySelectorAll('button:not(.nav-row-link)')]
      return {
        reference:
          row.querySelector('.nav-row-link')?.getAttribute('aria-label')?.split(' ')[0] ?? 'quiet',
        height: row.getBoundingClientRect().height,
        compact,
        leadless: row.classList.contains('nav-row-leadless'),
        // The middle: a fold's arrow turns as it opens, and its bounds grow on the way.
        lead: box ? box.left + box.width / 2 : Number.NaN,
        words: words?.getBoundingClientRect().left ?? Number.NaN,
        controls: controls.map((control) => control.getBoundingClientRect().height),
      }
    }),
  ) as Promise<Measured[]>
}

/** One value for every row that has it, within a pixel. */
function oneColumn(values: number[]) {
  const drawn = values.filter((value) => !Number.isNaN(value))
  expect(drawn.length).toBeGreaterThan(1)
  expect(Math.max(...drawn) - Math.min(...drawn)).toBeLessThanOrEqual(1)
  return drawn[0]
}

function holdsTheGrid(rows: Measured[], rowHeight: number) {
  // A fold and a compact row are one target tall; every other row has a line under its title.
  for (const row of rows) {
    if (row.compact || row.reference === 'quiet')
      expect(Math.abs(row.height - rowHeight), row.reference).toBeLessThanOrEqual(0.5)
    else expect(row.height, row.reference).toBeGreaterThan(rowHeight)
    for (const height of row.controls)
      expect(Math.abs(height - rowHeight), `${row.reference} control`).toBeLessThanOrEqual(0.5)
  }
  expect(rows.some((row) => row.reference === 'quiet')).toBe(true)
  const lead = oneColumn(rows.map((row) => row.lead))
  // A closed row without a lead keeps its number in a column of its own, one lead to the left.
  const words = oneColumn(rows.filter((row) => !row.leadless).map((row) => row.words))
  return { lead, words }
}

test('the rail’s list stands on one grid at 1280', async ({ page }) => {
  await open(page, { width: 1280, height: 800 })
  await expect(liveRow(page, 'ZED-1')).toBeAttached()
  await openFolds(page, '.nav-work-list')
  const { lead, words } = holdsTheGrid(await measure(page, '.nav-work-list'), 24)
  await titleOwnsTheLine(liveRow(page, 'MAIN-12'))
  await headsHold(page, '.nav-work-list', 24)
  // The space's fold stands in the signs' column, and a caption's words where the titles start.
  const middle = await page
    .locator('.nav-tree-chevron')
    .first()
    .evaluate((node) => {
      const { left, width } = node.getBoundingClientRect()
      return left + width / 2
    })
  expect(Math.abs(middle - lead)).toBeLessThanOrEqual(1)
  const note = await page.locator('.nav-tree-pinned .nav-tree-note-words').first().boundingBox()
  expect(Math.abs((note?.x ?? 0) - words)).toBeLessThanOrEqual(1)
  expect(await nothingRinged(page, '.nav-work-list')).toEqual([])
  // A closed row on the rail keeps its lead: the phone's panel is the only one that drops it.
  await expect(liveRow(page, 'MAIN-7').locator('.nav-row-lead')).toHaveCount(1)
  // A press with the pointer rings nothing either.
  await page.locator('.nav-tree-fold').first().click()
  expect(await nothingRinged(page, '.nav-work-list')).toEqual([])
  await page.getByRole('button', { name: 'Filter the live queue' }).click()
  const search = page.getByRole('searchbox', { name: 'Filter the live queue' })
  await page.keyboard.press('Tab')
  await expect(page.locator('.nav-tree-fold').first()).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(search).toBeFocused()
  const field = await search.getAttribute('class')
  await expect.poll(() => nothingRinged(page, '.nav-work-list')).toEqual([field])
})

test('activity and spaces scroll independently at 800px while navigation stays put', async ({
  page,
}) => {
  await open(page, { width: 1280, height: 800 })
  const list = page.locator('[data-nav-activity]')
  const spaces = page.locator('[data-nav-spaces]')
  await expect(spaces).toBeInViewport()
  await expect(liveRow(page, 'ZED-20')).toBeAttached()
  const room = await list.evaluate((node) => ({
    scroll: node.scrollHeight,
    client: node.clientHeight,
    across: node.scrollWidth - node.clientWidth,
  }))
  expect(room.scroll).toBeGreaterThan(room.client)
  expect(room.across).toBe(0)
  const still = [
    '.app-brand',
    '.work-action',
    '.nav-item.module-planning',
    // The connection's foot is empty while the stream is live, so Settings is the last thing.
    '.nav-item.module-settings',
  ]
  const before = await Promise.all(
    still.map((selector) => page.locator(selector).first().boundingBox()),
  )
  for (const box of before) expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(800)
  await list.evaluate((node) => node.scrollBy(0, 400))
  await expect.poll(() => list.evaluate((node) => node.scrollTop)).toBeGreaterThan(0)
  const after = await Promise.all(
    still.map((selector) => page.locator(selector).first().boundingBox()),
  )
  expect(after).toEqual(before)
  expect(await spaces.evaluate((node) => node.scrollTop)).toBe(0)
  const scroll = await list.evaluate((node) => node.scrollTop)
  await spaces.evaluate((node) => node.scrollBy(0, 400))
  await expect.poll(() => spaces.evaluate((node) => node.scrollTop)).toBeGreaterThan(0)
  expect(await list.evaluate((node) => node.scrollTop)).toBe(scroll)
  expect(await spaces.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
  // Nothing outside these two lists needs to scroll.
  const strays = await extraScrollers(page)
  expect(strays).toEqual([])
})

test('a phone opens the list in a panel over the page, with a finger’s rows and its focus', async ({
  page,
}) => {
  await open(page, { width: 390, height: 844 })
  const button = page.locator('.nav-work-rail')
  await expect(page.locator('.nav-work-list')).toBeHidden()
  await expect(page.locator('.nav-entry-fold')).toBeHidden()
  await expect(button).toBeVisible()
  // Every row on view: in the busy frame the goal at work, two items and a session in the
  // first space, one item in the second and the session under no space; and the twenty of the
  // third space. The held, quiet and pinned rows are not counted.
  await expect(button).toContainText('26')
  await expect(button).toHaveAccessibleName('Live queue: 26')

  await button.click()
  const panel = page.getByRole('dialog', { name: 'Live queue' })
  await expect(panel).toBeVisible()
  // Measured where it comes to rest: it slides in from the rail's edge.
  await settled(panel)
  await titleOwnsTheLine(liveRow(page, 'MAIN-12', '.side-panel-body'))
  const search = panel.getByRole('searchbox', { name: 'Filter the live queue' })
  await search.fill('Notes for the owner')
  await expect(liveRow(page, 'MAIN-20', '.side-panel-body')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(search).toHaveValue('')
  await expect(panel).toBeVisible()
  await openFolds(page, '.side-panel-body')
  const box = await panel.boundingBox()
  // The width `SidePanel` states for itself.
  expect(box).toMatchObject({ x: 0, width: 340 })
  expect(await panel.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
  holdsTheGrid(await measure(page, '.side-panel-body'), 44)
  await headsHold(page, '.side-panel-body', 44)
  const pinned = liveRow(page, 'MAIN-20', '.side-panel-body').locator('.nav-row-pin')
  expect(await pinned.boundingBox()).toMatchObject({ width: 44, height: 44 })
  await expect(liveRow(page, 'MAIN-12', '.side-panel-body').locator('.nav-row-pin')).toHaveCount(0)

  // Focus is held in the panel however far Tab goes.
  for (let press = 0; press < 60; press += 1) {
    await page.keyboard.press('Tab')
    expect(await panel.evaluate((node) => node.contains(document.activeElement))).toBe(true)
  }
  await page.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await expect(button).toBeFocused()

  await button.click()
  await panel.getByRole('button', { name: 'Close' }).click()
  await expect(panel).toBeHidden()
  await expect(button).toBeFocused()

  await button.click()
  await expect(panel).toBeVisible()
  await page.mouse.click(370, 600)
  await expect(panel).toBeHidden()
  await expect(button).toBeFocused()

  await button.click()
  await liveRow(page, 'MAIN-12', '.side-panel-body').locator('.nav-row-link').click()
  await expect(panel).toBeHidden()
  await expect(page).toHaveURL(/\/modules\/planning\/space\/[^/]+\/MAIN\?entity=/u)
})

test('a forced palette keeps the signs, and the open row is the system’s own pair throughout', async ({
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
  await expect(page.locator('.drawer')).toBeVisible()
  const frame = busyFrame()
  frame.spaces[0].rows.push(frameRow(workItemRef.reference, { state: 'working', agents: 1 }))
  await streams.live(frame)
  // Every sign is drawn in the palette's text, as the page's own words are, so none fades.
  const signs = page.locator('.nav-work-list .nav-row:not(.current) .session-sign')
  await expect(signs.first()).toBeVisible()
  const inks = await signs.evaluateAll((nodes) => [
    getComputedStyle(document.body).color,
    ...nodes.map((node) => getComputedStyle(node).color),
  ])
  expect(inks.length).toBeGreaterThan(2)
  expect(new Set(inks).size).toBe(1)

  const current = liveRow(page, workItemRef.reference)
  await expect(current.locator('.nav-row-link')).toHaveAttribute('aria-current', 'page')
  const seen = await current.evaluate((row) => {
    // What the palette's pair resolves to here, read off a probe the palette leaves alone.
    const probe = document.createElement('span')
    probe.style.cssText = 'color: HighlightText; background: Highlight; forced-color-adjust: none'
    document.body.append(probe)
    const pair = {
      ink: getComputedStyle(probe).color,
      ground: getComputedStyle(probe).backgroundColor,
    }
    probe.remove()
    const PARTS = {
      lead: '.nav-row-lead',
      number: '.nav-row-number',
      title: '.nav-row-title',
      meta: '.nav-row-meta',
      detail: '.nav-row-detail',
      sign: '.session-sign',
    }
    return {
      pair,
      ground: getComputedStyle(row).backgroundColor,
      inks: Object.entries(PARTS).flatMap(([part, selector]) =>
        [...row.querySelectorAll(selector)].map((node) => ({
          part,
          ink: getComputedStyle(node).color,
        })),
      ),
    }
  })
  expect(seen.ground).toBe(seen.pair.ground)
  // Every part the row draws, in the pair's ink; its number and title it always draws.
  expect(seen.inks.map(({ part }) => part)).toEqual(expect.arrayContaining(['number', 'title']))
  for (const { part, ink } of seen.inks) expect(ink, part).toBe(seen.pair.ink)
})

const running = (page: Page) =>
  page
    .locator('.nav-work-list')
    .evaluate(
      (list) =>
        [...list.querySelectorAll('.session-sign')]
          .flatMap((sign) => sign.getAnimations())
          .filter((animation) => animation.playState === 'running').length,
    )

test('the working sign turns, and reduced motion holds every one still', async ({ page }) => {
  await open(page, { width: 1280, height: 800 })
  await expect(liveRow(page, 'MAIN-12').locator('.session-sign-working')).toBeVisible()
  await expect.poll(() => running(page)).toBeGreaterThan(0)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect.poll(() => running(page)).toBe(0)
})

/**
 * On a phone a closed row has no sign for its lead, so it has no lead: the lead's column and
 * its gap go and the title takes their room, but for the row's own edge. The assertions state
 * that relation rather than numbers, against the open pinned row beside it.
 */
for (const width of [320, 390]) {
  test(`at ${width} px a closed row's title gets the room of an open row's lead and gap, and its ring, pin and box hold`, async ({
    page,
  }) => {
    await open(page, { width, height: 844 })
    await page.locator('.nav-work-rail').click()
    const panel = page.getByRole('dialog', { name: 'Live queue' })
    await expect(panel).toBeVisible()
    await settled(panel)
    await page.mouse.move(0, 0)
    await page.evaluate(() => document.fonts.ready)

    const closed = liveRow(page, 'MAIN-7', '.side-panel-body')

    // A pinned open row beside it keeps its lead: the closed one's number and title start one
    // lead further to the left, and its title is that much wider.
    const pinned = liveRow(page, 'MAIN-20', '.side-panel-body')
    const lead = await pinned.locator('.nav-row-lead').evaluate((node) => {
      const inset = getComputedStyle(node).getPropertyValue('--space-1')
      return node.getBoundingClientRect().width - Number.parseFloat(inset)
    })
    const startOf = async (row: typeof closed) => {
      const box = await row.locator('.nav-row-title').boundingBox()
      return box?.x ?? Number.NaN
    }
    expect(Math.abs((await startOf(pinned)) - (await startOf(closed)) - lead)).toBeLessThanOrEqual(
      1,
    )

    await expect(closed.locator('.nav-row-lead')).toHaveCount(0)

    // The pin of a pinned closed row stays a finger's target.
    expect(await closed.locator('.nav-row-pin').boundingBox()).toMatchObject({
      width: 44,
      height: 44,
    })

    // Nothing of the closed row stands outside its box, and it does not scroll across.
    const outside = await closed.evaluate((node) => {
      const box = node.getBoundingClientRect()
      return [...node.querySelectorAll<Element>('*')]
        .filter((child) => {
          const rect = child.getBoundingClientRect()
          return rect.width > 0 && (rect.left < box.left - 0.5 || rect.right > box.right + 0.5)
        })
        .map((child) => child.getAttribute('class') ?? child.tagName)
    })
    expect(outside).toEqual([])
    expect(await closed.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)

    // The keyboard's ring stands on the closed row's link, whole and inside the row and the panel.
    const link = closed.locator('.nav-row-link')
    await link.focus()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Tab')
    await expect(link).toBeFocused()
    const ring = await link.evaluate((node) => {
      const row = node.closest<HTMLElement>('.nav-row')
      const body = node.closest<HTMLElement>('.side-panel-body')
      if (!row || !body) throw new Error('a link outside its row or panel')
      const box = row.getBoundingClientRect()
      const frame = body.getBoundingClientRect()
      const drawn = getComputedStyle(node, '::before')
      const middleX = (box.left + box.right) / 2
      const middleY = (box.top + box.bottom) / 2
      const edges = [
        [box.left + 1, middleY],
        [box.right - 1, middleY],
        [middleX, box.top + 1],
        [middleX, box.bottom - 1],
      ]
      return {
        clipped:
          box.left < frame.left ||
          box.right > frame.right ||
          box.top < frame.top ||
          box.bottom > frame.bottom,
        hits: edges.map(([x, y]) => {
          const hit = document.elementFromPoint(x, y)
          return hit !== null && row.contains(hit)
        }),
        outline: drawn.outlineStyle,
        width: Number.parseFloat(drawn.outlineWidth),
      }
    })
    expect(ring.outline).toBe('solid')
    expect(ring.width).toBeGreaterThan(0)
    expect(ring.clipped).toBe(false)
    expect(ring.hits).toEqual([true, true, true, true])
    await page.mouse.move(0, 0)
  })
}
