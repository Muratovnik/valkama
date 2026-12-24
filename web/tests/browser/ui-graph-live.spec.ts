/**
 * Live work on the graph as the browser draws it: only the lines that reach work
 * being done now held wider in the hue of work under way, every sign standing still,
 * and in a forced palette every line in a colour of the palette's own, the live one in
 * its colour for what is picked out, each arrowhead with its line; and the key's samples, of
 * the lines and of the dots and the chevron drawn on them, each in its line's colour.
 *
 * Drawn on the harness's sample layout, where the first card is being worked
 * on and the second has fallen silent; `live=folded` also puts work under way
 * inside the folded largest goal.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { ratioOf } from './contrast.ts'
import { framesThat } from './graphFrames.ts'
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

/**
 * Each line, by whether it is live, whether it is drawn wider than a resting line, and whether
 * its arrowhead is drawn in its stroke's colour: a context line's in its dashes', since the
 * route under them draws no stroke of its own.
 */
const lines = (page: Page) =>
  page.locator('.vue-flow__edge').evaluateAll((edges) =>
    edges.map((edge) => {
      const path = edge.querySelector('.vue-flow__edge-path')
      if (!path) throw new Error('a line draws its path')
      const drawn = edge.querySelector('[data-dash]') ?? path
      const id = /url\(['"]?#(.+?)['"]?\)$/u.exec(path.getAttribute('marker-end') ?? '')?.[1]
      const head = id ? document.querySelector(`#${CSS.escape(id)} polyline`) : null
      if (!head) throw new Error('a line ends in its arrowhead')
      return {
        live: edge.classList.contains('live'),
        wide: Number.parseFloat(getComputedStyle(path).strokeWidth) > 1.6,
        headFollows: getComputedStyle(head).fill === getComputedStyle(drawn).stroke,
      }
    }),
  )

test('only a line that reaches work being done now is held wider, its arrowhead in its colour', async ({
  page,
}) => {
  await page.goto(surface())
  await settled(page)
  // The line between the two cards reaches the one being worked on; the line
  // folded onto the largest goal reaches only the silent one.
  expect(await lines(page)).toEqual([
    { live: true, wide: true, headFollows: true },
    { live: false, wide: false, headFollows: true },
  ])
  await page.goto(surface('folded'))
  await settled(page)
  expect(await lines(page)).toEqual([
    { live: true, wide: true, headFollows: true },
    { live: true, wide: true, headFollows: true },
  ])
  await expect(page.locator(`${framesThat('folded')} .graph-frame-working`).first()).toContainText(
    '1',
  )
})

test('an item a session holds without working on it stands still, and the key says so', async ({
  page,
}) => {
  await page.goto(surface())
  await settled(page)
  await expect(page.locator('.graph-legend [data-sign="held"]')).toHaveCount(0)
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
    { live: true, wide: true, headFollows: true },
    { live: false, wide: false, headFollows: true },
  ])
  // The key's entries by the sign each names (`data-sign`): one for each sign a card draws,
  // and none for a sign no card draws. Whatever else the key holds is not a sign's entry.
  const drawnSigns = await page
    .locator('.graph-flow .graph-live[data-live]')
    .evaluateAll((nodes) =>
      [...new Set(nodes.map((node) => (node as HTMLElement).dataset.live ?? ''))].toSorted(),
    )
  expect(drawnSigns).toEqual(['held', 'working'])
  const key = page.locator('.graph-legend [data-sign]')
  const keySigns = await key.evaluateAll((entries) =>
    entries.map((entry) => (entry as HTMLElement).dataset.sign ?? '').toSorted(),
  )
  expect(keySigns).toEqual(drawnSigns)
  const entryOf = (sign: string) => page.locator(`.graph-legend [data-sign="${sign}"]`)
  await expect(entryOf('working')).toHaveText('a session working on it')
  await expect(entryOf('held')).toHaveText('held, no work detected on this item')
  // The key's samples stand still: they say what a sign means, not that work goes on. Each
  // entry draws its sign; one without it would be an entry left unmeasured.
  expect(
    await key.evaluateAll((entries) =>
      entries.map((entry) => entry.querySelector('.session-sign')?.getAnimations().length ?? -1),
    ),
  ).toEqual(drawnSigns.map(() => 0))
})

/** The colours a forced palette has of its own, by the names CSS gives them. */
const PALETTE = ['Canvas', 'CanvasText', 'GrayText', 'Highlight', 'LinkText', 'ButtonText'] as const

/**
 * The field's ground, the palette's colours, and each line as drawn: its kind, whether it is
 * live, its stroke (its dashes' for a context line) with every run's, how wide that is, and the
 * fill and stroke of its arrowhead.
 */
const drawnPaint = (page: Page) =>
  page.evaluate((names) => {
    const palette = Object.fromEntries(
      names.map((name) => {
        const probe = document.createElement('i')
        probe.style.color = name
        document.body.append(probe)
        const resolved = getComputedStyle(probe).color
        probe.remove()
        return [name, resolved]
      }),
    )
    const field = document.querySelector('.graph-flow')
    if (!field) throw new Error('the field is drawn')
    const lines = [...document.querySelectorAll('.vue-flow__edge.graph-edge')].map((edge) => {
      const route = edge.querySelector('.vue-flow__edge-path')
      if (!route) throw new Error('a line draws its path')
      const runs = [...edge.querySelectorAll('[data-dash]')]
      const drawn = runs.length > 0 ? runs : [route]
      const id = /url\(['"]?#(.+?)['"]?\)$/u.exec(route.getAttribute('marker-end') ?? '')?.[1]
      const head = id ? document.querySelector(`#${CSS.escape(id)} polyline`) : null
      if (!head) throw new Error('a line ends in its arrowhead')
      return {
        block: edge.classList.contains('blocks'),
        live: edge.classList.contains('live'),
        dashed: runs.length > 0,
        strokes: drawn.map((path) => getComputedStyle(path).stroke),
        width: Number.parseFloat(getComputedStyle(drawn[0]).strokeWidth),
        head: { fill: getComputedStyle(head).fill, stroke: getComputedStyle(head).stroke },
      }
    })
    // The key's samples of a line: solid, dashed, or live; the dot drawn on a live one and the
    // chevron's arms on a block's.
    const key = [...document.querySelectorAll('.graph-legend .stroke')].map((sample) => ({
      dashed: sample.classList.contains('dashed'),
      live: sample.classList.contains('live'),
      colour: getComputedStyle(sample).borderTopColor,
    }))
    const dots = [...document.querySelectorAll('.graph-legend .flow-dot')].map(
      (dot) => getComputedStyle(dot).backgroundColor,
    )
    const chevrons = [...document.querySelectorAll('.graph-legend .chevron')].map((chevron) =>
      getComputedStyle(chevron, '::after'),
    )
    const arms = chevrons.map((drawn) => drawn.borderTopColor)
    // How wide an arm is drawn: its border as laid out, then scaled by its transform.
    const armWidths = chevrons.map((drawn) => {
      const { a, b } = new DOMMatrixReadOnly(drawn.transform)
      return Number.parseFloat(drawn.borderTopWidth) * Math.hypot(a, b)
    })
    // How far the middle of the square drawing the arms stands below its stroke's middle: it
    // turns and scales round that middle, so the chevron stands on its line where that does.
    const armsOff = [...document.querySelectorAll('.graph-legend .chevron')].map((sample) => {
      const drawn = getComputedStyle(sample, '::after')
      const stroke = Number.parseFloat(getComputedStyle(sample).borderTopWidth)
      const middle = Number.parseFloat(drawn.top) + Number.parseFloat(drawn.height) / 2
      return middle + stroke / 2
    })
    return {
      ground: getComputedStyle(field).backgroundColor,
      palette,
      lines,
      key,
      dots,
      arms,
      armWidths,
      armsOff,
    }
  }, PALETTE)

test("in the app's own palette the key's samples take their lines' colours, a block's, a context line's and a live one's", async ({
  page,
}) => {
  await page.goto(surface('none'))
  await settled(page)
  const rest = await drawnPaint(page)
  expect(rest.lines.map(({ block, live, dashed }) => ({ block, live, dashed }))).toEqual([
    { block: true, live: false, dashed: false },
    { block: false, live: false, dashed: true },
  ])
  const [block, context] = rest.lines
  // A block's, a context line's, and the block's line a chevron stands on, its arms as the line.
  expect(rest.key).toEqual([
    { dashed: false, live: false, colour: block.strokes[0] },
    { dashed: true, live: false, colour: context.strokes[0] },
    { dashed: false, live: false, colour: block.strokes[0] },
  ])
  expect(rest.arms).toEqual([block.strokes[0]])
  // 1.5px as the field's chevrons are, not a border's whole pixel.
  expect(rest.armWidths).toHaveLength(1)
  expect(rest.armWidths[0]).toBeCloseTo(1.5, 2)
  expect(rest.armsOff).toHaveLength(1)
  expect(rest.armsOff[0]).toBeCloseTo(0, 2)
  expect(rest.dots).toEqual([])
  await page.goto(surface('folded'))
  await settled(page)
  const live = await drawnPaint(page)
  const [running] = live.lines
  expect(running.live).toBe(true)
  // The live line's, and the one its dot runs along, the dot in the line's hue.
  expect(live.key.filter((sample) => sample.live).map((sample) => sample.colour)).toEqual([
    running.strokes[0],
    running.strokes[0],
  ])
  expect(live.dots).toEqual([running.strokes[0]])
})

for (const colorScheme of ['dark', 'light'] as const)
  test(`in the ${colorScheme} forced palette every line keeps a colour of the palette's own, a block apart from a context line and a live one picked out, and its arrowhead follows it`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme, forcedColors: 'active' })
    // Nobody at work: the block between the cards and the context line folded onto a goal rest.
    await page.goto(surface('none'))
    await settled(page)
    const rest = await drawnPaint(page)
    const colours = Object.values(rest.palette)
    expect(rest.lines.map(({ block, live, dashed }) => ({ block, live, dashed }))).toEqual([
      { block: true, live: false, dashed: false },
      { block: false, live: false, dashed: true },
    ])
    for (const line of rest.lines) {
      expect(new Set(line.strokes).size).toBe(1)
      expect(colours).toContain(line.strokes[0])
      // The colour kept for what is picked out says work goes on, so a resting line never takes it.
      expect(line.strokes[0]).not.toBe(rest.palette.Highlight)
      // A line on the field is seen against its ground at 3:1 at least, as any drawing must be.
      expect(ratioOf(line.strokes[0], rest.ground)).toBeGreaterThanOrEqual(3)
      expect(line.head).toEqual({ fill: line.strokes[0], stroke: line.strokes[0] })
    }
    const [block, context] = rest.lines
    // Both emulated palettes keep a quieter colour apart from the text's.
    expect(rest.palette.GrayText).not.toBe(rest.palette.CanvasText)
    expect(block.strokes[0]).not.toBe(context.strokes[0])
    // The key's samples name each kind in its line's colour, the chevron's arms as a block's.
    expect(rest.key).toEqual([
      { dashed: false, live: false, colour: block.strokes[0] },
      { dashed: true, live: false, colour: context.strokes[0] },
      { dashed: false, live: false, colour: block.strokes[0] },
    ])
    expect(rest.arms).toEqual([block.strokes[0]])
    // Work on both: each line, dashed or not, in the colour kept for what is picked out, wider.
    await page.goto(surface('folded'))
    await settled(page)
    const live = await drawnPaint(page)
    expect(live.lines.map(({ live: running, dashed }) => ({ running, dashed }))).toEqual([
      { running: true, dashed: false },
      { running: true, dashed: true },
    ])
    for (const line of live.lines) {
      expect(line.strokes.every((stroke) => stroke === live.palette.Highlight)).toBe(true)
      expect(line.width).toBeGreaterThan(1.6)
      expect(line.head).toEqual({ fill: live.palette.Highlight, stroke: live.palette.Highlight })
    }
    expect(live.key.filter((sample) => sample.live).map((sample) => sample.colour)).toEqual([
      live.palette.Highlight,
      live.palette.Highlight,
    ])
    expect(live.dots).toEqual([live.palette.Highlight])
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
        ...document.querySelectorAll('.graph-live .session-sign, .graph-legend .session-sign'),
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
