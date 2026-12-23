import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { enableExecutionTab } from './executionFixtures.ts'
import { frames } from './frames.ts'
import { spaceScope } from './planningFixtures.ts'
import { sixtyEvents } from './served/cardParts.ts'
import { pressWhereItStands } from './stuckPress.ts'
import { test } from './test.ts'

test.beforeEach(({ page }) => enableExecutionTab(page))

async function topOf(locator: Locator): Promise<number> {
  const box = await locator.boundingBox()
  return box?.y ?? 0
}

/**
 * Where the sections stood on every frame painted while `act` ran. A place lost and
 * found again inside one frame costs nothing; one lost across a frame is the complaint.
 */
async function framesOfTabs(tabs: Locator, act: () => Promise<void>): Promise<number[]> {
  const sampler = await tabs.evaluateHandle((strip) => {
    const frames: number[] = []
    let running = true
    const sample = () => {
      if (!running) return
      frames.push(Math.round(strip.getBoundingClientRect().y))
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
    return {
      stop: () => {
        running = false
        return frames
      },
    }
  })
  await act()
  // Past a paint, so that a place lost after the press has reached a frame.
  await frames(tabs)
  return sampler.evaluate((running) => running.stop())
}

for (const width of [1440, 390]) {
  test(`the sections stay under the pointer going to each section and back to Overview at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 500 })
    await installBackend(page, { events: sixtyEvents(), longRead: true })
    await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
    await page.locator('.work-item-column[data-state="dev"] .work-item-tile').first().click()
    const drawer = page.locator('.drawer')
    await expect(drawer.locator('.card-facts')).toBeVisible()
    await expect(drawer).toHaveCSS('transform', 'none')
    const body = drawer.locator('.drawer-frame-body')
    const tabs = drawer.locator('.drawer-frame-tabs')
    const sections = tabs.getByRole('tab')
    const edge = Math.round(await topOf(body))
    const atRest = Math.round(await topOf(tabs))
    const bodyBox = await body.boundingBox()

    await expect(sections).toHaveCount(5)
    for (const shown of [1, 2, 3, 4]) {
      // Read down Overview with the wheel, past where the sections stick.
      await page.mouse.move(
        (bodyBox?.x ?? 0) + (bodyBox?.width ?? 0) / 2,
        (bodyBox?.y ?? 0) + (bodyBox?.height ?? 0) / 2,
      )
      await page.mouse.wheel(0, 700)
      await expect.poll(() => topOf(tabs)).toBeCloseTo(edge, 0)

      // A section tall enough holds them there; a short one lets them down only as far
      // as its own height has to.
      const going = await framesOfTabs(tabs, async () => {
        await pressWhereItStands(page, sections.nth(shown))
        await expect(drawer.locator('.overview')).toBeHidden()
      })
      const room = await body.evaluate((node) => node.scrollHeight - node.clientHeight)
      const held = Math.max(edge, atRest - room)
      expect(going.every((top) => top === edge || top === held)).toBe(true)
      expect(Math.round(await topOf(tabs))).toBe(held)

      // Overview is long, so back there nothing has a reason to move at all.
      const back = await framesOfTabs(tabs, async () => {
        await pressWhereItStands(page, sections.first())
        await expect(drawer.locator('.overview')).toBeVisible()
      })
      expect([...new Set(back)]).toEqual([held])
    }
  })
}

for (const width of [1440, 390]) {
  test(`Shift+Tab from the content into the stuck sections leaves the place alone at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 700 })
    await installBackend(page, { longRead: true })
    await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
    await page.locator('.work-item-column[data-state="dev"] .work-item-tile').first().click()
    const drawer = page.locator('.drawer')
    await expect(drawer.locator('.card-facts')).toBeVisible()
    await expect(drawer).toHaveCSS('transform', 'none')
    const body = drawer.locator('.drawer-frame-body')
    const tabs = drawer.locator('.drawer-frame-tabs')
    const edge = Math.round(await topOf(body))
    const atRest = Math.round(await topOf(tabs))

    // The sections have just stuck, and the content's first control stands right under them.
    const bodyBox = await body.boundingBox()
    await page.mouse.move(
      (bodyBox?.x ?? 0) + (bodyBox?.width ?? 0) / 2,
      (bodyBox?.y ?? 0) + (bodyBox?.height ?? 0) / 2,
    )
    await page.mouse.wheel(0, atRest - edge + 8)
    await expect.poll(() => topOf(tabs)).toBeCloseTo(edge, 0)
    const place = await body.evaluate((node) => node.scrollTop)
    const first = drawer.locator('.drawer-frame-content').locator('button, a[href]').first()
    await first.focus()
    await expect(first).toBeInViewport()
    expect(await body.evaluate((node) => node.scrollTop)).toBe(place)

    // The sections are one Tab stop, on the one shown.
    const frames = await framesOfTabs(tabs, async () => {
      await page.keyboard.press('Shift+Tab')
      await expect(tabs.getByRole('tab', { selected: true })).toBeFocused()
    })
    expect([...new Set(frames)]).toEqual([edge])
    expect(await body.evaluate((node) => node.scrollTop)).toBe(place)
  })
}

test('a refused move answered from another section brings the checklist into view', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 700 })
  await installBackend(page, { longRead: true })
  await page.route('**/api/planning/work-item/transition', (route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/json',
      body: JSON.stringify({
        error: {
          code: 'workflow_guard',
          message: '[checklist] MAIN-264 has 1 open checklist step(s)',
        },
      }),
    }),
  )
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
  await page.locator('.work-item-column[data-state="dev"] .work-item-tile').first().click()
  const drawer = page.locator('.drawer')
  await expect(drawer.locator('.card-facts')).toBeVisible()
  await expect(drawer).toHaveCSS('transform', 'none')
  await drawer
    .locator('.drawer-frame-tabs')
    .getByRole('tab', { name: 'Relations', exact: true })
    .click()
  await drawer.locator('.card-state').first().click()
  await page.getByRole('option', { name: 'Done', exact: true }).click()
  await drawer.getByRole('button', { name: 'Go to the conditions', exact: true }).click()
  await expect(drawer.locator('.overview')).toBeVisible()
  await expect(drawer.getByRole('heading', { name: /^Conditions/u }).first()).toBeInViewport()
})

type HeadShare = 'under' | 'half' | 'over'

/** Size the window to the head. Its fact rows can wrap or change spacing. */
async function sizeToHead(page: Page, width: number, body: Locator, height: HeadShare) {
  const head = await body
    .locator('.drawer-frame-content')
    .evaluate((node) => (node as HTMLElement).offsetTop)
  const fixed = await body.evaluate((node) => window.innerHeight - node.clientHeight)
  const readingArea = 2 * head + { under: 1, half: 0, over: -1 }[height]
  await page.setViewportSize({ width, height: fixed + readingArea })
  // The split panel follows the viewport on the next resize observation.
  await expect(body).toHaveJSProperty('clientHeight', readingArea)
}

/** The card from its tile, read down with the wheel until the sections stick. */
async function cardReadDown(page: Page, width: number, height: number | HeadShare) {
  await page.setViewportSize({ width, height: typeof height === 'number' ? height : 700 })
  await installBackend(page, { longRead: true })
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
  await page.locator('.work-item-column[data-state="dev"] .work-item-tile').first().click()
  const drawer = page.locator('.drawer')
  await expect(drawer.locator('.card-facts')).toBeVisible()
  await expect(drawer).toHaveCSS('transform', 'none')
  const body = drawer.locator('.drawer-frame-body')
  const tabs = drawer.locator('.drawer-frame-tabs')
  if (typeof height !== 'number') await sizeToHead(page, width, body, height)
  const edge = Math.round(await topOf(body))
  const atRest = Math.round(await topOf(tabs))
  const box = await body.boundingBox()
  await page.mouse.move(
    (box?.x ?? 0) + (box?.width ?? 0) / 2,
    (box?.y ?? 0) + (box?.height ?? 0) / 2,
  )
  await page.mouse.wheel(0, 1500)
  await expect.poll(() => topOf(tabs)).toBeCloseTo(edge, 0)
  const place = await body.evaluate((node) => node.scrollTop)
  return { atRest, body, drawer, edge, place, sections: tabs.getByRole('tab'), tabs }
}

const placeOf = (body: Locator) => body.evaluate((node) => node.scrollTop)

for (const [width, height] of [
  // One pixel more reading room keeps a visible head in place even as facts wrap.
  [1680, 'under'],
  // The head and tabs fill exactly half of the new section's reading area.
  // A shorter section just before it must not make the head look taller.
  [1680, 'half'],
  [390, 700],
] as const) {
  const size = typeof height === 'number' ? `${width}×${height}px` : `head ${height} height`

  test(`walking the sections from the keyboard holds the strip, and Tab passes it once, at ${size}`, async ({
    page,
  }) => {
    const { atRest, body, drawer, edge, place, sections, tabs } = await cardReadDown(
      page,
      width,
      height,
    )
    // Pressing the section already shown changes nothing.
    await pressWhereItStands(page, sections.first())
    await expect(sections.first()).toBeFocused()
    expect(await placeOf(body)).toBe(place)

    // The arrows show each section in turn, from its own top, and the strip ends where a
    // press leaves it: where it stood, or only as far down as a short section has to. On
    // the way it does not drop to where it stands unstuck, which is where a browser
    // scrolls a stuck control it is asked to show. A section that fills in after it is
    // shown may settle the strip over a frame or two, as it does for a press.
    for (const [key, reached] of [
      ['ArrowRight', 1],
      ['ArrowRight', 2],
      ['ArrowRight', 3],
      ['ArrowRight', 4],
      ['ArrowLeft', 3],
      ['ArrowLeft', 2],
      ['ArrowLeft', 1],
      ['ArrowLeft', 0],
    ] as const) {
      const before = Math.round(await topOf(tabs))
      const frames = await framesOfTabs(tabs, async () => {
        await page.keyboard.press(key)
        await expect(sections.nth(reached)).toBeFocused()
        await expect(sections.nth(reached)).toHaveAttribute('aria-selected', 'true')
      })
      const room = await body.evaluate((node) => node.scrollHeight - node.clientHeight)
      const held = Math.max(before, atRest - room)
      const step = `${key} to ${reached}: ${JSON.stringify({ atRest, before, held, frames })}`
      expect(frames.at(-1), step).toBe(held)
      expect(
        frames.every((top) => top < atRest || held === atRest),
        step,
      ).toBe(true)
    }

    // Read down Overview again, then in from the content: one Shift+Tab reaches the section
    // shown, and the place stays. The control is off above the fold, as one is that kept
    // focus while the wheel read on.
    const box = await body.boundingBox()
    await page.mouse.move((box?.x ?? 0) + (box?.width ?? 0) / 2, (box?.y ?? 0) + 40)
    await page.mouse.wheel(0, 1500)
    await expect.poll(() => topOf(tabs)).toBeCloseTo(edge, 0)
    const readTo = await placeOf(body)
    const first = drawer.locator('.drawer-frame-content').locator('button, a[href]').first()
    await first.evaluate((node) => (node as HTMLElement).focus({ preventScroll: true }))
    const coming = await framesOfTabs(tabs, async () => {
      await page.keyboard.press('Shift+Tab')
      await expect(sections.first()).toBeFocused()
      expect(await placeOf(body)).toBe(readTo)
    })
    expect([...new Set(coming)]).toEqual([edge])

    // A Shift+Tab past the sections goes up to the head, which comes back into view for it.
    await page.keyboard.press('Shift+Tab')
    const focusedInHead = drawer.locator('.drawer-frame-lead :focus')
    await expect(focusedInHead).toHaveCount(1)
    await expect(focusedInHead).toBeInViewport()

    // A Tab from the sections is an ordinary Tab: it goes to the content's first control.
    await sections.first().focus()
    await page.keyboard.press('Tab')
    await expect(first).toBeFocused()
    await expect(first).toBeInViewport()
  })
}

test('a head taller than half the reading area makes room after a short section', async ({
  page,
}) => {
  // Narrow enough for the properties to stand in the head, which makes it a tall one.
  const { body, sections, tabs, atRest } = await cardReadDown(page, 900, 'over')
  await pressWhereItStands(page, sections.nth(2))
  await expect(sections.nth(2)).toBeFocused()
  expect(await placeOf(body)).toBe(0)
  await page.keyboard.press('ArrowRight')
  await expect(sections.nth(3)).toBeFocused()
  await expect(sections.nth(3)).toHaveAttribute('aria-selected', 'true')
  await expect.poll(() => placeOf(body)).toBeGreaterThan(0)
  expect(Math.round(await topOf(tabs))).toBeLessThan(atRest)
})

async function focusEndOfHead(drawer: Locator) {
  // Start keyboard navigation in the fixed bar. The holder's hint becomes a stop on the
  // first Tab. A blocked card puts it before the priority and labels, not at the end.
  const holder = drawer.locator('.drawer-frame-lead .card-holder-name')
  await expect(holder).toBeAttached()
  await drawer.locator('[data-drawer-controls]').getByRole('button').last().press('Shift+Tab')
  await expect(holder).toHaveAttribute('tabindex', '0')
  const last = drawer
    .locator(
      '.drawer-frame-lead :is(a[href],button:enabled,[tabindex="0"]):not([tabindex="-1"]):visible',
    )
    .last()
  await last.evaluate((node) => (node as HTMLElement).focus({ preventScroll: true }))
  await expect(last).toBeFocused()
}

test('from the head, a Tab into the stuck sections leaves the place alone', async ({ page }) => {
  const { body, drawer, edge, place, sections } = await cardReadDown(page, 1680, 700)
  // Focus left behind in the head, which the wheel has read past.
  await focusEndOfHead(drawer)
  await page.keyboard.press('Tab')
  await expect(sections.first()).toBeFocused()
  expect(await placeOf(body)).toBe(place)
  expect(Math.round(await topOf(sections.first()))).toBeLessThanOrEqual(edge + 20)
})

test('sections below the fold of a short window are still brought into view for the keyboard', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 240 })
  await installBackend(page, { longRead: true })
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
  await page.locator('.work-item-column[data-state="dev"] .work-item-tile').first().click()
  const drawer = page.locator('.drawer')
  await expect(drawer.locator('.card-facts')).toBeAttached()
  await expect(drawer).toHaveCSS('transform', 'none')
  const sections = drawer.locator('.drawer-frame-tabs').getByRole('tab')
  await focusEndOfHead(drawer)
  await expect(sections.first()).not.toBeInViewport()
  await page.keyboard.press('Tab')
  await expect(sections.first()).toBeFocused()
  await expect(sections.first()).toBeInViewport()
})

for (const width of [1440, 390]) {
  test(`a section stands whole on the frame it is chosen, Execution to Memory at ${width}px`, async ({
    page,
  }) => {
    const { drawer, sections, tabs } = await cardReadDown(page, width, 700)
    await pressWhereItStands(page, sections.nth(1))
    await expect(drawer.locator('.overview')).toBeHidden()
    const memory = drawer.locator('.memory-hint')
    const frames = await framesOfTabs(tabs, async () => {
      await pressWhereItStands(page, sections.nth(2))
      await expect(memory).toContainText('Sample')
    })
    // The sections may move once, to where Memory leaves them; they stood at 180px for a frame
    // and then at 155px, Memory filling in its source after it was shown.
    const moves = frames.filter((top, at) => at > 0 && top !== frames[at - 1])
    expect(moves.length, JSON.stringify(frames)).toBeLessThanOrEqual(1)
  })
}

test('the sections are tabs over the panel they show, walked along the row', async ({ page }) => {
  const { drawer, sections } = await cardReadDown(page, 1440, 700)
  const strip = drawer.getByRole('tablist', { name: 'Work item sections' })
  await expect(strip.getByRole('tab')).toHaveCount(5)
  const panel = drawer.locator('.inspector-panel')
  const named = async () => {
    const shown = strip.getByRole('tab', { selected: true })
    await expect(panel).toHaveAttribute('aria-labelledby', (await shown.getAttribute('id')) ?? '')
    await expect(shown).toHaveAttribute('aria-controls', (await panel.getAttribute('id')) ?? '')
  }
  await named()
  await sections.first().focus()
  await page.keyboard.press('ArrowRight')
  await expect(sections.nth(1)).toHaveAttribute('aria-selected', 'true')
  await expect(drawer.locator('.overview')).toBeHidden()
  await named()
  // Up and Down are the page's: the row of tabs is walked left and right only.
  await page.keyboard.press('ArrowDown')
  await expect(sections.nth(1)).toBeFocused()
  await expect(sections.nth(1)).toHaveAttribute('aria-selected', 'true')
})
