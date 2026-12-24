/**
 * A card zoomed out past reading, as the built app draws it: its reference stands whole
 * inside the block whatever its length, clear of the sign of live work its card draws, which
 * stands on the block's lower corner and which the key names. What an agent is doing on it
 * is said in words in its name and its tooltip.
 *
 * Served the broad synthetic space, with the longest reference a space can give on one
 * working card and one held card.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { graphRoute } from './chainFixtures.ts'
import { closeKey, openKey } from './graphKey.ts'
import { overviewSpace } from './served/graphs.ts'
import { spaceAnswer } from './servedAnswers.ts'
import { test } from './test.ts'

/** Eight letters of the widest kind and nine digits: the most a reference can be. */
const LONGEST = ['WWWWWWWW-888888888', 'ABCDEFGH-123456789']

async function serve(page: Page) {
  await installBackend(page)
  await page.route('**/api/planning?*', (route) =>
    route.fulfill(spaceAnswer(new URL(route.request().url()).searchParams, overviewSpace(LONGEST))),
  )
}

// The zoom actions name their destinations. They must be equally reachable on one line.
// On a phone this space does not fit at the floor, so the framing control goes to its start.
const CAMERA_NAMES = {
  en: { zoom: ['Zoom in', 'Zoom out'], whole: 'Fit whole graph', start: 'Go to graph start' },
  ru: { zoom: ['Приблизить', 'Отдалить'], whole: 'Весь граф', start: 'К началу графа' },
}
const CAMERA_WIDTHS = [
  { width: 1920, framing: 'whole' },
  { width: 1440, framing: 'whole' },
  { width: 1280, framing: 'whole' },
  { width: 760, framing: 'whole' },
  { width: 390, framing: 'start' },
] as const

for (const locale of ['en', 'ru'] as const) {
  const widths = CAMERA_WIDTHS.map(({ width, framing }) => ({
    width,
    names: [...CAMERA_NAMES[locale].zoom, CAMERA_NAMES[locale][framing]],
  }))

  test(`camera controls share a line and a height in ${locale}`, async ({ page }) => {
    await serve(page)
    await page.addInitScript((lang) => localStorage.setItem('valkama-locale', lang), locale)
    await page.goto(graphRoute({}))
    const zoom = page.getByRole('group', {
      name: locale === 'ru' ? 'Масштаб графа' : 'Graph zoom',
      exact: true,
    })
    for (const { width, names } of widths) {
      await page.setViewportSize({ width, height: 911 })
      await expect(zoom).toBeVisible()
      for (const name of names)
        await expect(zoom.getByRole('button', { name, exact: true })).toBeVisible()
      const buttons = zoom.getByRole('button')
      await expect(buttons).toHaveCount(names.length)
      const bounds = await buttons.evaluateAll((nodes) =>
        nodes.map((node) => {
          const { top, bottom, left, right } = node.getBoundingClientRect()
          return { top, bottom, left, right }
        }),
      )
      expect(new Set(bounds.map((box) => box.top)).size).toBe(1)
      expect(new Set(bounds.map((box) => box.bottom)).size).toBe(1)
      expect(bounds.every((box) => box.left >= 0 && box.right <= width)).toBe(true)
    }
  })
}

/** Open the field and take the camera out to its farthest. */
async function zoomedOut(page: Page) {
  await page.setViewportSize({ width: 1500, height: 900 })
  await page.goto(graphRoute({}))
  await expect(page.locator('.graph-canvas.settled')).toBeVisible()
  await page.mouse.move(750, 500)
  await page.keyboard.down('Control')
  for (let step = 0; step < 8; step += 1) await page.mouse.wheel(0, 240)
  await page.keyboard.up('Control')
  await expect(page.locator('.flow-node-overview').first()).toBeAttached()
}

/**
 * How far each reference's text stands past its block, in the field's own units, and whether
 * it meets the block's sign of live work, where the block draws one.
 */
const overruns = (page: Page) =>
  page.locator('.flow-node-overview-reference').evaluateAll((references) =>
    references.map((reference) => {
      const range = document.createRange()
      range.selectNodeContents(reference)
      const text = range.getBoundingClientRect()
      const block = reference.closest('.flow-node-card')
      const card = block?.getBoundingClientRect()
      if (!card) throw new Error('a reference stands on its card')
      const scale = card.width / 264
      const sign = block?.querySelector('[data-live]')?.getBoundingClientRect()
      return {
        reference: reference.textContent.trim(),
        left: (card.left - text.left) / scale,
        right: (text.right - card.right) / scale,
        signed: sign !== undefined,
        underSign:
          sign !== undefined &&
          sign.left < text.right &&
          text.left < sign.right &&
          sign.top < text.bottom &&
          text.top < sign.bottom,
      }
    }),
  )

test('a reference of any length stands whole inside its block when zoomed out', async ({
  page,
}) => {
  await serve(page)
  await zoomedOut(page)
  const seen = await overruns(page)
  expect(seen.map((one) => one.reference)).toEqual(expect.arrayContaining(LONGEST))
  // The two longest stand on the blocks with live work, and clear of their sign.
  expect(seen.filter((one) => one.signed).map((one) => one.reference)).toEqual(
    expect.arrayContaining(LONGEST),
  )
  expect(seen.filter((one) => one.underSign)).toEqual([])
  expect(seen.filter((one) => one.left > 0.5 || one.right > 0.5)).toEqual([])
})

test('a short reference keeps the size it has always been drawn at', async ({ page }) => {
  await serve(page)
  await zoomedOut(page)
  const sizes = await page.locator('.flow-node-overview-reference').evaluateAll((references) =>
    references.map((reference) => ({
      length: reference.textContent.trim().length,
      scale: new DOMMatrix(getComputedStyle(reference).transform).a,
    })),
  )
  // Grown to read at this zoom (`GraphNodeBlock`): a short one at the one size every short one
  // is drawn at, and nothing drawn larger; only a long one gives some of it up.
  const short = sizes.filter((size) => size.length <= 8)
  expect(short.length).toBeGreaterThan(0)
  const grown = new Set(short.map((size) => size.scale))
  expect(grown.size).toBe(1)
  const [largest = 0] = grown
  expect(largest).toBeGreaterThan(1)
  expect(Math.max(...sizes.map((size) => size.scale))).toBe(largest)
})

test('a block carries the sign its card draws, the key names it, and its name and tooltip say it', async ({
  page,
}) => {
  await serve(page)
  await zoomedOut(page)
  // The working block and the held one draw the sign their cards draw, and no other block
  // draws one (production-graph-block-live.spec.ts measures it).
  await expect(page.locator('.flow-node-overview').first()).toBeVisible()
  const signs = page.locator('.flow-node-overview [data-live]')
  await expect(signs).toHaveCount(2)
  expect(
    await signs.evaluateAll((drawn) =>
      drawn.map((sign) => (sign as HTMLElement).dataset.live ?? '').toSorted(),
    ),
  ).toEqual(['held', 'working'])
  await expect(signs.locator('.session-sign')).toHaveCount(2)
  // The key names both, as it does close up, so zooming past reading changes no word of it.
  const key = await openKey(page)
  const keyed = key.locator('[data-sign]')
  await expect(keyed).toHaveCount(2)
  await expect(keyed.filter({ visible: true })).toHaveCount(2)
  await closeKey(page)
  const working = page.locator('.flow-node-card').filter({ hasText: LONGEST[0] })
  await expect(working).toHaveAccessibleName(/ · working$/u)
  await expect(working).toHaveAttribute('data-tooltip', /working/u)
  const held = page.locator('.flow-node-card').filter({ hasText: LONGEST[1] })
  await expect(held).toHaveAttribute('data-tooltip', /held/u)
})

test('zoomed out, a block keeps the state in its name and the frame its count', async ({
  page,
}) => {
  await serve(page)
  await zoomedOut(page)
  await expect(page.locator('.graph-frame-working').first()).toContainText('1')
  await expect(page.locator('.flow-node-card').filter({ hasText: LONGEST[0] })).toHaveAttribute(
    'data-tooltip',
    /working/u,
  )
})
