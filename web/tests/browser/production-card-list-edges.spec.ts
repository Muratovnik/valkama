/**
 * The lists of a card, measured where they are drawn: what each block draws first stands on
 * the edge of the column it is in. A row whose fill keeps an inset under the pointer stands
 * that inset outside the column, so its words start where the heading over it does; a mark
 * in a target larger than itself stands on the edge and its target reaches outward.
 *
 * Each list here once drew three edges in one column: a chain's rows 8px inside their
 * headings, its group names at two more places after a dot and after a chevron; a session
 * in Relations 8px inside its label; a step's box 6px inside the checklist's heading.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { chainOf, mapMember } from '../fixtures/chainMap.ts'
import { namedSession } from '../support/sessionNames.ts'
import { asGoal, serve, showChain, withDiscoveries } from './chainFixtures.ts'
import { enableExecutionTab } from './executionFixtures.ts'
import { frames } from './frames.ts'
import { openMeasuredCard } from './measuredCard.ts'
import { workItem, workItemRef } from './planningFixtures.ts'
import { test } from './test.ts'
import { wordsLeft } from './wordsLeft.ts'

/** Under a pixel: two edges a reader sees as one. */
const ONE_EDGE = 0.5

const ROOT = { id: workItem.work_item_id, reference: workItemRef.reference, title: workItem.title }
const LONG = 'Перенести проверку целостности хранилища в отдельный этап сборки и описать откат'

/** Each element's box: its left edge and its width. */
function boxes(locator: Locator) {
  return locator.evaluateAll((nodes) =>
    nodes.map((node) => {
      const box = node.getBoundingClientRect()
      return { left: box.left, width: box.width }
    }),
  )
}

function spread(values: number[]): number {
  return Math.max(...values) - Math.min(...values)
}

function expectOneEdge(values: number[], edge: number) {
  for (const value of values) expect(Math.abs(value - edge)).toBeLessThanOrEqual(ONE_EDGE)
}

/** Nine under way, so the group stops after a screenful and offers the rest. */
const members = [
  ...Array.from({ length: 9 }, (_, index) =>
    mapMember(`MAIN-${101 + index}`, 'active', workItemRef.reference, {
      title: `${LONG} ${index + 1}`,
    }),
  ),
  mapMember('MAIN-120', 'review', workItemRef.reference, { title: LONG }),
  mapMember('MAIN-121', 'blocked', workItemRef.reference, { title: LONG }),
  mapMember('MAIN-130', 'done', workItemRef.reference, { title: LONG }),
  mapMember('MAIN-131', 'done', null, { title: LONG }),
]

/** A task's chain past its links as a card opens it: Done folded. */
async function openChain(page: Page, width: number) {
  await openMeasuredCard(page, { width, height: 1000 }, {}, () =>
    serve(page, chainOf(ROOT, members)),
  )
  await showChain(page)
  const list = page.locator('.drawer section.chain .chain-members')
  await expect(list.locator('.chain-row')).toHaveCount(8 + 2)
  return list
}

/** «Chart and pace» under a goal's work, and the edge of the section's words. */
async function openPace(page: Page, width: number) {
  await openMeasuredCard(page, { width, height: 1000 }, { card: asGoal }, () =>
    serve(page, chainOf(ROOT, members)),
  )
  await showChain(page)
  // The fixture's days are the whole chain's.
  await withDiscoveries(page)
  const section = page.locator('.drawer section.chain')
  const pace = section.locator('.chain-details-toggle')
  await pace.waitFor()
  const [edge = Number.NaN] = await wordsLeft(section.getByRole('heading').first())
  return { edge, pace }
}

/**
 * Every heading's marks on the edge the rows start at, the folded Done among them: each group's
 * dot and the Done chevron drawn where they stand, each slot on the edge, and every name after
 * them at one edge. The chevron is a different glyph folded and open, so both states are read.
 */
async function expectHeadingsOnEdge(list: Locator, edge: number) {
  const headings = list.locator('.chain-group-title, .chain-done-toggle')
  await expect(headings).toHaveCount(4)
  // Done's slot is its toggle's box, whose start its chevron's square shares.
  const slots = await boxes(list.locator('.chain-group-title > :first-child, .chain-done-toggle'))
  expect(slots).toHaveLength(4)
  expectOneEdge(
    slots.map((slot) => slot.left),
    edge,
  )
  // The visible marks, not their slots: a dot drawn inside a larger slot, or a chevron's icon
  // with padding, starts further in than the slot does.
  const dots = await boxes(list.locator('.chain-group-title .state-dot'))
  const [chevron] = await boxes(list.locator('.chain-done-toggle svg path'))
  expect(dots).toHaveLength(3)
  expect(chevron).toBeDefined()
  expectOneEdge(
    dots.map((dot) => dot.left),
    edge,
  )
  expectOneEdge([chevron?.left ?? Number.NaN], edge)
  expect(spread(await wordsLeft(headings))).toBeLessThanOrEqual(ONE_EDGE)
}

for (const width of [1280, 390]) {
  test(`a chain's rows and headings start at one edge at ${width}px`, async ({ page }) => {
    const list = await openChain(page, width)
    const [column] = await boxes(list)
    const edge = column?.left ?? Number.NaN
    // The card's scroller, which cuts whatever leaves it.
    const scrollerLeft = await list.evaluate((node) => {
      let up = node.parentElement
      while (up && getComputedStyle(up).overflowY === 'visible') up = up.parentElement
      return up?.getBoundingClientRect().left ?? 0
    })

    // Folded, as a card opens: the heads, Done's chevron in its folded glyph.
    await expectHeadingsOnEdge(list, edge)

    // Open: Done's rows join the list and its chevron takes the open glyph.
    await list.locator('.chain-done-toggle').click()
    await expect(list.locator('.chain-row')).toHaveCount(8 + 2 + 2)

    // Every row's words on the column's edge, its fill reaching outside it and not cut.
    const rows = list.locator('.chain-row')
    expectOneEdge(await wordsLeft(rows), edge)
    for (const fill of await boxes(rows)) {
      expect(fill.left).toBeLessThan(edge)
      expect(fill.left).toBeGreaterThanOrEqual(scrollerLeft)
    }
    await expectHeadingsOnEdge(list, edge)

    // The way to the rest of a long group reads as the list's own end.
    const rest = list.locator('.chain-more')
    const restBoxes = await boxes(rest)
    expectOneEdge(
      restBoxes.map((fill) => fill.left),
      edge,
    )
    expectOneEdge(await wordsLeft(rest), edge + 8)
  })
}

/**
 * Where the toggle's chevron is drawn, held to `edge`, and where its words start, read once a
 * frame is drawn: Chromium answers a path's old box for the frame its `d` changed in.
 */
async function chevronOn(toggle: Locator, edge: number, what: string): Promise<number> {
  await frames(toggle)
  const [chevron] = await boxes(toggle.locator('svg path'))
  const left = chevron?.left ?? Number.NaN
  // The chain's Done toggle aligns with its status dots; the other controls keep an inset.
  const inside = await toggle.evaluate((element) =>
    element.matches('.disclosure-toggle, .chain-details-toggle'),
  )
  if (inside) {
    const [box] = await boxes(toggle)
    expect.soft(Math.abs((box?.left ?? Number.NaN) - edge), what).toBeLessThanOrEqual(ONE_EDGE)
    expect.soft(left - edge, what).toBeGreaterThanOrEqual(7.5)
    edge += 8
  }
  expect
    .soft(Math.abs(left - edge), `${what}: ${left} against ${edge}`)
    .toBeLessThanOrEqual(ONE_EDGE)
  const [words = Number.NaN] = await wordsLeft(toggle)
  return words
}

/**
 * A disclosure folded and then open: its chevron drawn on `edge` in both of its glyphs, and its
 * words where they were. The set draws a chevron inside a square whose side bearings differ by
 * direction, so a toggle that put the square on the edge stood its folded chevron 6px in and
 * its open one 4px in.
 */
async function expectFoldOnEdge(toggle: Locator, edge: number, what: string) {
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  const folded = await chevronOn(toggle, edge, `${what}, folded`)
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  const open = await chevronOn(toggle, edge, `${what}, open`)
  expect
    .soft(Math.abs(open - folded), `${what}: its words moved, ${folded} to ${open}`)
    .toBeLessThanOrEqual(ONE_EDGE)
}

for (const width of [1280, 390]) {
  test(`a goal's detail control keeps its inset at ${width}px`, async ({ page }) => {
    const { edge, pace } = await openPace(page, width)
    await expect(pace).toBeVisible()
    await expectFoldOnEdge(pace, edge, 'chart')
  })

  test(`a chain's Done stays aligned with the dots at ${width}px`, async ({ page }) => {
    const list = await openChain(page, width)
    // The section's heading starts its edge.
    const section = page.locator('.drawer section.chain')
    const [edge = Number.NaN] = await wordsLeft(section.getByRole('heading').first())
    const done = list.locator('.chain-done-toggle')
    await expect(done).toBeVisible()
    await expectFoldOnEdge(done, edge, 'done')
  })
}

const report = { done: LONG, next: '' }

for (const width of [1280, 390]) {
  test(`a card's disclosures keep their chevrons inside their column at ${width}px`, async ({
    page,
  }) => {
    await enableExecutionTab(page)
    await openMeasuredCard(
      page,
      { width, height: 1000 },
      {
        card: (read) => ({ ...read, summary: report }),
      },
    )
    const drawer = page.locator('.drawer')

    // The outcome's name is its toggle; the preview's label starts its column.
    const outcome = drawer.locator('.outcome')
    const [label = Number.NaN] = await wordsLeft(outcome.locator('.outcome-preview-label'))
    await expectFoldOnEdge(outcome.getByRole('button').first(), label, 'outcome')

    // An attempt's details under its facts.
    await drawer.getByRole('tab', { name: /Execution/u }).click()
    const attempt = drawer.locator('.attempt').first()
    const [fact = Number.NaN] = await wordsLeft(attempt.locator('.fact-name').first())
    const detail = attempt.locator('.attempt-context .disclosure-toggle')
    await expectFoldOnEdge(detail, fact, 'attempt')

    // Memory's technical details under the field's hint, which names the folder searched.
    await drawer.getByRole('tab', { name: /Memory/u }).click()
    const form = drawer.locator('.memory-form')
    await form.getByRole('textbox').fill('store')
    await form.getByRole('button').click()
    const technical = drawer.locator('.memory .disclosure-toggle')
    await expect(technical).toBeVisible()
    const [source = Number.NaN] = await wordsLeft(drawer.locator('.memory-hint'))
    await expectFoldOnEdge(technical, source, 'memory')
  })
}

/** Whether a toggle's chevron is drawn inside what answers a press and inside its focus ring. */
function pressOf(node: Element) {
  const chevron = node.querySelector('svg path')?.getBoundingClientRect()
  if (!chevron) return null
  const box = node.getBoundingClientRect()
  const style = getComputedStyle(node)
  const ring = Number.parseFloat(style.outlineOffset) + Number.parseFloat(style.outlineWidth)
  const hit = document.elementFromPoint(chevron.left + 0.5, chevron.top + chevron.height / 2)
  return {
    focused: node.matches(':focus-visible'),
    pressable: hit !== null && node.contains(hit),
    ringed:
      box.left - ring <= chevron.left &&
      chevron.right <= box.right + ring &&
      box.top - ring <= chevron.top &&
      chevron.bottom <= box.bottom + ring,
  }
}

const INSIDE = { focused: true, pressable: true, ringed: true }

/**
 * A chevron standing outside its press would be a mark nothing answers and a ring that cuts
 * it, and one in its own muted ink would vanish from a forced palette, which clears that ink.
 */
test("a chain's chevrons stay inside their press, its ring and the palette's ink", async ({
  page,
}) => {
  for (const opened of [
    async () => {
      const { edge, pace } = await openPace(page, 1280)
      return { edge, toggle: pace }
    },
    async () => {
      const list = await openChain(page, 1280)
      const [edge = Number.NaN] = await wordsLeft(
        page.locator('.drawer section.chain').getByRole('heading').first(),
      )
      return { edge, toggle: list.locator('.chain-done-toggle') }
    },
  ]) {
    const { edge, toggle } = await opened()
    // Keyboard focus, with no pointer press before it, then open from the keyboard.
    await toggle.focus()
    expect(await toggle.evaluate(pressOf)).toEqual(INSIDE)
    await page.keyboard.press('Enter')
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await chevronOn(toggle, edge, 'pressed open')
    expect(await toggle.evaluate(pressOf)).toEqual(INSIDE)
    // The palette's own colours, read under it: outside it they name other values.
    await page.emulateMedia({ forcedColors: 'active' })
    // The palette's arrival is a change of colour, which reduced motion draws a frame later.
    await frames(toggle)
    const system = await page.evaluate(() =>
      ['CanvasText', 'ButtonText', 'LinkText'].map((name) => {
        const probe = document.body.appendChild(document.createElement('span'))
        probe.style.cssText = `color: ${name}; forced-color-adjust: none`
        const value = getComputedStyle(probe).color
        probe.remove()
        return value
      }),
    )
    const ink = await toggle.locator('svg').evaluate((svg) => getComputedStyle(svg).color)
    expect(system).toContain(ink)
    await page.emulateMedia({ forcedColors: 'none' })
  }
})

const KNOWN = '6f1c2a8e-0000-4000-8000-000000000201'
const UNKNOWN = '6f1c2a8e-0000-4000-8000-000000000202'

/** One session the server knows, which a press opens, and one it does not, which stands as words. */

const withSessions = (read: Record<string, unknown>) => ({
  ...read,
  refs: [KNOWN, UNKNOWN].map((value, index) => ({
    kind: 'session',
    value,
    label: `${LONG} ${index + 1}`,
    author: 'the owner',
    at: '2026-08-13T08:00:00Z',
  })),
})

for (const width of [1280, 390]) {
  test(`a session in Relations starts where its label does at ${width}px`, async ({ page }) => {
    await openMeasuredCard(
      page,
      { width, height: 1000 },
      { card: withSessions, sessionNames: [namedSession(KNOWN, { title: 'First draft' })] },
    )
    await page.getByRole('tab', { name: /Relations|Связи/u }).click()
    const rows = page.locator('.ref-row').filter({ has: page.locator('.session-link') })
    await expect(rows).toHaveCount(2)
    const pressable = rows.nth(0).locator('.session-link [role="button"]')
    const still = rows.nth(1).locator('.session-link')
    await expect(pressable).toHaveText('First draft')
    await expect(still).toBeVisible()
    await expect(still.getByRole('button')).toHaveCount(0)
    const [first = Number.NaN, second = Number.NaN] = await wordsLeft(rows.locator('.ref-kind'))

    expectOneEdge(await wordsLeft(pressable), first)
    expectOneEdge(await wordsLeft(still), second)
  })
}

const steps = [
  {
    id: '123e4567-e89b-42d3-a456-426614174201',
    text: LONG,
    done: true,
    done_by: 'agent',
    by_previous_holder: false,
  },
  { id: '123e4567-e89b-42d3-a456-426614174202', text: LONG, done: false, claimed_by: 'agent' },
  { id: '123e4567-e89b-42d3-a456-426614174203', text: 'Короткий шаг', done: false },
].map((step) => ({ claimed_by: '', done_by: '', by_previous_holder: false, ...step }))

for (const width of [1280, 390]) {
  test(`a step's box stands on the checklist's edge at ${width}px`, async ({ page }) => {
    await openMeasuredCard(
      page,
      { width, height: 1000 },
      {
        card: (read) => ({ ...read, checklist: steps }),
      },
    )
    await expect(page.locator('.step-row')).toHaveCount(steps.length)

    const [list] = await boxes(page.locator('.checklist'))
    const edge = list?.left
    const marks = await boxes(page.locator('.step-mark'))
    expect(marks).toHaveLength(steps.length)
    expectOneEdge(
      marks.map((mark) => mark.left),
      edge ?? Number.NaN,
    )
    // The box keeps its whole target: it reaches outward rather than shrinking.
    const targets = await boxes(page.locator('.step'))
    expect(targets).toHaveLength(steps.length)
    for (const target of targets) expect(target.width).toBe(28)
  })
}
