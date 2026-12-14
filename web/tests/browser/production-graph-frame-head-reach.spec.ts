/**
 * A goal frame's header as the hand and the keyboard meet it, at the scale the field opens
 * at and in screen pixels, through the transform the page applies.
 *
 * The fold is a square target of 28px under a fine pointer and 44px under a finger or on a
 * phone's width, and reaches none of the goal's words; the goal's button is no smaller than
 * 24px either way. Each control's ring, read off the pixels it draws, encloses its own
 * drawing with air round it and never the other control, folded and open; at rest and under
 * the pointer neither draws one, and the goal's face under the pointer leaves the chevron
 * alone.
 *
 * Served the broad synthetic space, which opens at the least scale a field is read at.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { frames } from './frames.ts'
import { camera, openBroadField, settledCamera } from './graphFieldCamera.ts'
import { movedSince, picture } from './graphPixels.ts'
import type { Box } from './graphPixels.ts'
import { test } from './test.ts'

/**
 * The headers whose fold is drawn wholly inside the field, the first row's among them: the
 * field's edge has to leave each its whole target, as the air above the first row does.
 */
async function foldedInSight(page: Page): Promise<Locator[]> {
  const field = await page.locator('.vue-flow').boundingBox()
  if (!field) throw new Error('no field')
  const heads = page.locator('.vue-flow .graph-frame-head:has(.graph-frame-fold)')
  const found: Locator[] = []
  for (let index = 0; index < (await heads.count()); index += 1) {
    const box = await heads.nth(index).locator('.graph-frame-fold').boundingBox()
    if (
      box &&
      box.x >= field.x &&
      box.y >= field.y &&
      box.x + 40 < field.x + field.width &&
      box.y + box.height < field.y + field.height
    )
      found.push(heads.nth(index))
  }
  return found
}

/**
 * The first of `heads` drawn whole inside the field with the air its rings are read in: a
 * picture of a header cut by the field's edge reads pixels the header does not draw.
 */
async function wholeInSight(page: Page, heads: Locator[]): Promise<Locator> {
  const field = await page.locator('.vue-flow').boundingBox()
  if (!field) throw new Error('no field')
  for (const head of heads) {
    const box = await head.boundingBox()
    if (
      box &&
      box.x - 12 >= field.x &&
      box.y - 12 >= field.y &&
      box.x + box.width + 12 <= field.x + field.width &&
      box.y + box.height + 4 <= field.y + field.height
    )
      return head
  }
  throw new Error('no header is drawn whole inside the field')
}

/** How far below the field's top the first row of folds stands, and the folds measured. */
async function firstRow(page: Page, heads: Locator[]) {
  const field = await page.locator('.vue-flow').boundingBox()
  const tops = await page
    .locator('.vue-flow .graph-frame-fold')
    .evaluateAll((folds) => folds.map((fold) => fold.getBoundingClientRect().top))
  const measured = await Promise.all(
    heads.map((head) =>
      head.locator('.graph-frame-fold').evaluate((fold) => fold.getBoundingClientRect().top),
    ),
  )
  return { top: Math.min(...tops) - (field?.y ?? 0), first: Math.min(...tops), measured }
}

/** The square of points round the fold that a press there gives to the fold, by hit test. */
function foldTarget(head: Locator) {
  return head.evaluate((element) => {
    const fold = element.querySelector('.graph-frame-fold') as HTMLElement
    const box = fold.getBoundingClientRect()
    let hits = 0
    const seen = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity }
    for (let y = Math.floor(box.top - 70); y < box.bottom + 10; y += 1)
      for (let x = Math.floor(box.left - 70); x < box.right + 10; x += 1) {
        const hit = document.elementFromPoint(x + 0.5, y + 0.5)
        if (hit === null || !fold.contains(hit)) continue
        hits += 1
        seen.left = Math.min(seen.left, x)
        seen.right = Math.max(seen.right, x + 1)
        seen.top = Math.min(seen.top, y)
        seen.bottom = Math.max(seen.bottom, y + 1)
      }
    const width = seen.right - seen.left
    const height = seen.bottom - seen.top
    // The goal's words: a press on any of them is never the fold's.
    const open = element.querySelector('.graph-frame-open') as HTMLElement
    const words = [
      ...open.querySelectorAll('.graph-frame-reference, .graph-frame-title, .graph-frame-count'),
    ]
    const stolen = words.filter((word) => {
      const range = document.createRange()
      range.selectNodeContents(word)
      const drawn = range.getBoundingClientRect()
      const points = [
        [drawn.left + 1, drawn.top + 1],
        [drawn.left + 1, drawn.bottom - 1],
        [(drawn.left + drawn.right) / 2, (drawn.top + drawn.bottom) / 2],
      ]
      return points.some(([x, y]) => fold.contains(document.elementFromPoint(x, y)))
    })
    const goal = open.getBoundingClientRect()
    return {
      filled: hits / (width * height),
      height,
      width,
      stolen: stolen.map((word) => word.textContent?.trim() ?? ''),
      goal: { width: goal.width, height: goal.height },
    }
  })
}

for (const { least, touch, width } of [
  { width: 1280, touch: false, least: 28 },
  { width: 1280, touch: true, least: 44 },
  { width: 390, touch: false, least: 44 },
]) {
  test.describe(`${touch ? 'under a finger' : 'under a mouse'} at ${width}px`, () => {
    test.use({ hasTouch: touch })

    test(`at ${width}px a fold is a ${least}px square at the opening scale, and the goal's words stay the goal's`, async ({
      page,
    }) => {
      // The camera is waited for once, and the time goes to foldTarget's hit-test scan: for each
      // fold in sight it asks elementFromPoint about every point of a box that reaches 70 px past
      // the fold's top and left and 10 px past its bottom and right. About 16 s alone at 1280px
      // when 8a5287969 sized the budget, which a full suite on a busy machine pushed past the
      // default 30 s.
      test.setTimeout(90_000)
      await openBroadField(page, width)
      await settledCamera(page)
      expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(touch)
      const { zoom } = await camera(page)
      // The field opens at a reading scale, never further out than 0.75.
      expect(zoom).toBeGreaterThanOrEqual(0.75)
      const heads = await foldedInSight(page)
      expect(heads.length).toBeGreaterThan(0)
      // The first row is among them: no fold stands above the field's top, cut by it.
      const row = await firstRow(page, heads)
      expect(row.top, 'the first row of folds stands inside the field').toBeGreaterThanOrEqual(0)
      expect(Math.min(...row.measured), 'the first row is measured').toBeCloseTo(row.first, 0)
      for (const head of heads) {
        const target = await foldTarget(head)
        const where = `a fold at ${zoom}`
        expect(target.width, `${where}: across`).toBeGreaterThanOrEqual(least)
        expect(target.height, `${where}: down`).toBeGreaterThanOrEqual(least)
        // A square, not a ragged patch whose corners happen to span it.
        expect(target.filled, `${where}: filled`).toBeGreaterThan(0.98)
        expect(target.stolen, `${where}: the goal's words`).toEqual([])
        expect(target.goal.width).toBeGreaterThanOrEqual(24)
        expect(target.goal.height).toBeGreaterThanOrEqual(24)
      }
    })
  })
}

const ringSince = (page: Page, area: Box, now: string, rest: string) =>
  movedSince(page, area, [now, rest], 'ring')

/** Two coordinates on one ray, within the half pixel a picture at two pixels a unit holds. */
const near = (a: number, b: number) => Math.abs(a - b) <= 0.75

/** Whether the ring stands on all four sides of a point: a ray each way meets it. */
function encloses(ring: [number, number][], [x, y]: [number, number]) {
  return {
    up: ring.some(([px, py]) => near(px, x) && py < y),
    down: ring.some(([px, py]) => near(px, x) && py > y),
    left: ring.some(([px, py]) => near(py, y) && px < x),
    right: ring.some(([px, py]) => near(py, y) && px > x),
  }
}

const enclosed = (sides: ReturnType<typeof encloses>) => Object.values(sides).every(Boolean)

/** How near the ring comes to a box: 0 where it lies on it. */
function clearance(ring: [number, number][], box: Box) {
  return Math.min(
    ...ring.map(([x, y]) => {
      const dx = Math.max(box.left - x, 0, x - box.right)
      const dy = Math.max(box.top - y, 0, y - box.bottom)
      return Math.hypot(dx, dy)
    }),
  )
}

/** The chevron as drawn, and each of the goal's words, read by a Range over them. */
function drawings(head: Locator) {
  return head.evaluate((element) => {
    const chevron = element.querySelector(
      '.graph-frame-fold svg path, .graph-frame-fold svg polyline',
    )
    const words = [
      ...element.querySelectorAll(
        '.graph-frame-open .graph-frame-reference, .graph-frame-open .graph-frame-title, .graph-frame-open .graph-frame-count',
      ),
    ].map((word) => {
      const range = document.createRange()
      range.selectNodeContents(word)
      return {
        text: word.textContent?.trim() ?? '',
        box: range.getBoundingClientRect().toJSON() as Box,
      }
    })
    const head = element.getBoundingClientRect()
    return {
      chevron: (chevron as Element).getBoundingClientRect().toJSON() as Box,
      fold: (element.querySelector('.graph-frame-fold') as Element)
        .getBoundingClientRect()
        .toJSON() as Box,
      words,
      area: {
        left: head.left - 12,
        right: head.right + 12,
        top: head.top - 12,
        bottom: head.bottom + 4,
      },
    }
  })
}

const centre = (box: Box): [number, number] => [
  (box.left + box.right) / 2,
  (box.top + box.bottom) / 2,
]

/** What of a ring a control's own style draws now: an outline, or a band behind it. */
const ringStyle = (control: Locator) =>
  control.evaluate((element) => {
    const drawn: string[] = []
    const own = getComputedStyle(element)
    if (own.outlineStyle !== 'none' && Number.parseFloat(own.outlineWidth) > 0)
      drawn.push('outline')
    const probe = document.createElement('span')
    probe.style.color = 'var(--color-focus-ring)'
    document.body.append(probe)
    const ring = getComputedStyle(probe).color
    probe.remove()
    for (const part of ['::before', '::after']) {
      const pseudo = getComputedStyle(element, part)
      if (pseudo.content !== 'none' && pseudo.backgroundColor === ring) drawn.push(part)
    }
    return drawn
  })

/** Two frames, so a change has painted. */
const painted = (page: Page) => frames(page.locator(':root'))

/**
 * The header's rings and faces in one state: none at rest or under the pointer, where the
 * goal's face leaves the chevron alone, and each control's own, reached by the keyboard.
 */
async function expectRings(page: Page, head: Locator, state: string) {
  const fold = head.locator('.graph-frame-fold')
  const open = head.locator('.graph-frame-open')
  // Under the pointer, no ring, and the goal's face leaves the chevron alone. Each face is
  // what its ring is then read against, so the ring is all that a focus adds.
  await page.mouse.move(0, 0)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await painted(page)
  let drawn = await drawings(head)
  const chevronAtRest = await picture(page, drawn.fold)
  await page.mouse.move(...centre(drawn.words[0].box))
  await painted(page)
  expect(await ringStyle(open), `${state}: the goal hovered`).toEqual([])
  expect
    .soft(
      await movedSince(page, drawn.fold, [await picture(page, drawn.fold), chevronAtRest], 'all'),
      `${state}: the chevron under the goal's face`,
    )
    .toEqual([])
  const goalFace = await picture(page, drawn.area)
  await page.mouse.move(...centre(drawn.fold))
  await painted(page)
  expect(await ringStyle(fold), `${state}: the fold hovered`).toEqual([])
  const foldFace = await picture(page, drawn.area)
  await page.mouse.move(0, 0)
  await painted(page)

  // The fold, reached by the keyboard.
  await page.keyboard.press('Shift')
  await fold.focus()
  await expect(fold).toBeFocused()
  expect(await fold.evaluate((element) => element.matches(':focus-visible'))).toBe(true)
  await painted(page)
  drawn = await drawings(head)
  let ring = await ringSince(page, drawn.area, await picture(page, drawn.area), foldFace)
  expect(ring.length, `${state}: the fold's ring`).toBeGreaterThan(0)
  expect(
    enclosed(encloses(ring, centre(drawn.chevron))),
    `${state}: the fold rings its chevron`,
  ).toBe(true)
  expect(clearance(ring, drawn.chevron), `${state}: air round the chevron`).toBeGreaterThanOrEqual(
    1,
  )
  for (const word of drawn.words) {
    expect(
      enclosed(encloses(ring, centre(word.box))),
      `${state}: the fold rings «${word.text}»`,
    ).toBe(false)
    expect(
      clearance(ring, word.box),
      `${state}: the fold's ring off «${word.text}»`,
    ).toBeGreaterThanOrEqual(1)
  }

  // The goal's button, reached by the keyboard.
  await page.keyboard.press('ArrowRight')
  await expect(open).toBeFocused()
  expect(await open.evaluate((element) => element.matches(':focus-visible'))).toBe(true)
  await painted(page)
  drawn = await drawings(head)
  ring = await ringSince(page, drawn.area, await picture(page, drawn.area), goalFace)
  expect(ring.length, `${state}: the goal's ring`).toBeGreaterThan(0)
  expect(
    enclosed(encloses(ring, centre(drawn.chevron))),
    `${state}: the goal rings the chevron`,
  ).toBe(false)
  expect(
    clearance(ring, drawn.chevron),
    `${state}: the goal's ring off the chevron`,
  ).toBeGreaterThanOrEqual(1)
  for (const word of drawn.words) {
    expect(
      enclosed(encloses(ring, centre(word.box))),
      `${state}: the goal rings «${word.text}»`,
    ).toBe(true)
    expect(clearance(ring, word.box), `${state}: air round «${word.text}»`).toBeGreaterThanOrEqual(
      1,
    )
  }
}

test.describe('the rings of a header', () => {
  test.use({ deviceScaleFactor: 2 })

  test('each control rings its own drawing and nothing else, folded and open', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openBroadField(page, 1280)
    await settledCamera(page)
    const head = await wholeInSight(page, await foldedInSight(page))
    const fold = head.locator('.graph-frame-fold')
    await expect(fold).toHaveAttribute('aria-expanded', 'true')
    await expectRings(page, head, 'open')
    await fold.focus()
    await page.keyboard.press('Enter')
    await expect(fold).toHaveAttribute('aria-expanded', 'false')
    await expect(page.locator('.graph-canvas.settled')).toBeVisible()
    await settledCamera(page)
    await expectRings(page, head, 'folded')
  })
})
