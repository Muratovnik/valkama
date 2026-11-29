/**
 * Live work on the graph as the browser draws it: only the lines that reach work
 * being done now held wider in the hue of work under way, every sign standing still,
 * and the live line in the forced palette's own colour for what is picked out.
 *
 * Drawn on the harness's sample layout, where the first card is being worked
 * on and the second has fallen silent; `live=folded` also puts work under way
 * inside the folded largest goal.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { test } from './test.ts'

const surface = (live = '') => {
  const query = new URLSearchParams({ surface: 'graph', lang: 'en' })
  if (live) query.set('live', live)
  return `/tests/browser/harness.html?${query.toString()}`
}

async function settled(page: Page) {
  await expect(page.locator('.graph-flow.settled')).toBeVisible()
  await expect(page.locator('.graph-frame')).toHaveCount(3)
}

/** Each line, by whether it is live and whether it is drawn wider than a resting line. */
const lines = (page: Page) =>
  page.locator('.vue-flow__edge').evaluateAll((edges) =>
    edges.map((edge) => {
      const path = edge.querySelector('.vue-flow__edge-path')
      if (!path) throw new Error('a line draws its path')
      return {
        live: edge.classList.contains('live'),
        wide: Number.parseFloat(getComputedStyle(path).strokeWidth) > 1.6,
      }
    }),
  )

test('only a line that reaches work being done now is held wider', async ({ page }) => {
  await page.goto(surface())
  await settled(page)
  // The line between the two cards reaches the one being worked on; the line
  // folded onto the largest goal reaches only the silent one.
  expect(await lines(page)).toEqual([
    { live: true, wide: true },
    { live: false, wide: false },
  ])
  await page.goto(surface('folded'))
  await settled(page)
  expect(await lines(page)).toEqual([
    { live: true, wide: true },
    { live: true, wide: true },
  ])
  await expect(page.locator('.graph-frame.folded .graph-frame-working').first()).toContainText('1')
})

test('an item a session holds without working on it stands still, and the key says so', async ({
  page,
}) => {
  await page.goto(surface())
  await settled(page)
  await expect(page.locator('.graph-legend-sign[data-sign="held"]')).toHaveCount(0)
  await page.goto(surface('held'))
  await settled(page)
  const held = page.locator('.graph-live[data-live="held"]')
  await expect(held).toHaveText('held')
  // Its sign stands still, and so does the working card's beside it.
  const turns = (live: string) =>
    page
      .locator(`.graph-live[data-live="${live}"] .session-sign`)
      .first()
      .evaluate((sign) => sign.getAnimations().length)
  expect(await turns('held')).toBe(0)
  expect(await turns('working')).toBe(0)
  // The line it reaches is not live, and the key names each sign the cards draw.
  expect(await lines(page)).toEqual([
    { live: true, wide: true },
    { live: false, wide: false },
  ])
  // The key's entries by the sign each names (`data-sign`): one for each sign a card draws,
  // and none for a sign no card draws. Whatever else the key holds is not a sign's entry.
  const drawnSigns = await page
    .locator('.graph-flow .graph-live[data-live]')
    .evaluateAll((nodes) =>
      [...new Set(nodes.map((node) => (node as HTMLElement).dataset.live ?? ''))].toSorted(),
    )
  expect(drawnSigns).toEqual(['held', 'working'])
  const key = page.locator('.graph-legend-on-field [data-sign]')
  const keySigns = await key.evaluateAll((entries) =>
    entries.map((entry) => (entry as HTMLElement).dataset.sign ?? '').toSorted(),
  )
  expect(keySigns).toEqual(drawnSigns)
  const entryOf = (sign: string) => page.locator(`.graph-legend-on-field [data-sign="${sign}"]`)
  await expect(entryOf('working')).toHaveText('a session working on it')
  await expect(entryOf('held')).toHaveText('held by a session, not worked on now')
  // The key's samples stand still: they say what a sign means, not that work goes on. Each
  // entry draws its sign; one without it would be an entry left unmeasured.
  expect(
    await key.evaluateAll((entries) =>
      entries.map((entry) => entry.querySelector('.session-sign')?.getAnimations().length ?? -1),
    ),
  ).toEqual(drawnSigns.map(() => 0))
})

test('in a forced palette the live line is drawn in the colour kept for what is picked out', async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: 'active' })
  await page.goto(surface())
  await settled(page)
  const paint = await page.evaluate(() => {
    const probe = document.createElement('i')
    probe.style.color = 'Highlight'
    document.body.append(probe)
    const highlight = getComputedStyle(probe).color
    probe.remove()
    const stroke = (selector: string) => {
      const path = document.querySelector(selector)
      return path ? getComputedStyle(path).stroke : ''
    }
    return {
      highlight,
      live: stroke('.vue-flow__edge.live .vue-flow__edge-path'),
      rest: stroke('.vue-flow__edge:not(.live) .vue-flow__edge-path'),
    }
  })
  expect(paint.live).toBe(paint.highlight)
  expect(paint.rest).not.toBe(paint.highlight)
})

test('in a forced palette a live context line draws its dashes in that colour too, held wider', async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: 'active' })
  await page.goto(surface('folded'))
  await settled(page)
  // The line folded onto the largest goal is the sample's one context line, three runs long.
  const runs = page.locator('[data-dash]')
  await expect(runs).toHaveCount(3)
  const paint = await page.evaluate(() => {
    const probe = document.createElement('i')
    probe.style.color = 'Highlight'
    document.body.append(probe)
    const highlight = getComputedStyle(probe).color
    probe.remove()
    const strokes = [...document.querySelectorAll('[data-dash]')].map((run) => {
      const style = getComputedStyle(run)
      return { stroke: style.stroke, width: Number.parseFloat(style.strokeWidth) }
    })
    return { highlight, strokes }
  })
  for (const run of paint.strokes) {
    expect(run.stroke).toBe(paint.highlight)
    expect(run.width).toBeGreaterThan(1.6)
  }
})

for (const colorScheme of ['dark', 'light'] as const)
  test(`in the ${colorScheme} forced palette the sessions' signs stay drawn, on a card and in the key`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme, forcedColors: 'active' })
    await page.goto(surface('held'))
    await settled(page)
    const paint = await page.evaluate(() => {
      const ground = getComputedStyle(document.body).backgroundColor
      const signs = [
        ...document.querySelectorAll('.graph-live .session-sign, .graph-legend-sign .session-sign'),
      ]
      // A sign is a stroke in its colour, so its colour is what stays drawn.
      return { ground, signs: signs.map((sign) => getComputedStyle(sign).color) }
    })
    // Two cards' signs and the key's two samples.
    expect(paint.signs).toHaveLength(4)
    for (const sign of paint.signs) {
      expect(sign).not.toBe('rgba(0, 0, 0, 0)')
      expect(sign).not.toBe(paint.ground)
    }
  })
