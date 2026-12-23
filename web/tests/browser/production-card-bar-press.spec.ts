import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { copiedTexts } from './pageClipboard.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'
import { heldBy } from './served/cards.ts'
import { test } from './test.ts'

/**
 * A part of a card's bar that has begun to fade takes no press, and one a press already
 * went down on keeps it until the release. Both are read with the fade held where the
 * race used to be, so neither depends on how fast the machine draws.
 */

const COPY_REFERENCE = `Copy ${workItemRef.reference}`

async function openLongCard(page: Page) {
  await page.setViewportSize({ width: 1024, height: 844 })
  await installBackend(page, {
    longRead: true,
    card: (read) => ({ ...read, claim_ref: 'user', claim: null, claim_state: 'unconfirmed' }),
  })
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      entity: planningWorkItemEntity(workItemRef),
    }),
  )
  const drawer = page.locator('.drawer')
  await expect(drawer.locator('.card-facts')).toBeVisible()
  // The drawer has stopped sliding in: the pointer below lands on what it was aimed at.
  await expect(drawer).toHaveCSS('transform', 'none')
  return drawer
}

async function centreOf(locator: Locator) {
  const bounds = await locator.boundingBox()
  if (!bounds) throw new Error('not laid out')
  return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }
}

/**
 * Scrolls the big title past the scroller's top and comes back once the card has heard
 * it. The card's own observer was made first, so it hears the crossing first, and the
 * bar it redraws from that is in place before this one hears it.
 */
function scrollTitleAway(body: Locator) {
  return body.evaluate(
    (scroller) =>
      new Promise<void>((done) => {
        const title = scroller.querySelector('.drawer-frame-name')
        if (!title) throw new Error('no title')
        const observer = new IntersectionObserver(
          (entries) => {
            const entry = entries.at(-1)
            if (
              entry &&
              !entry.isIntersecting &&
              entry.boundingClientRect.bottom <= (entry.rootBounds?.top ?? 0)
            ) {
              observer.disconnect()
              done()
            }
          },
          { root: scroller },
        )
        observer.observe(title)
        scroller.scrollTo({ top: scroller.scrollHeight })
      }),
  )
}

test('a press on the part of the bar that has begun to fade does nothing', async ({ page }) => {
  const drawer = await openLongCard(page)
  const bar = drawer.locator('.drawer-frame-bar')
  const identity = bar.locator('.drawer-frame-identity')
  const reference = identity.getByRole('button', { name: COPY_REFERENCE, exact: true })
  const at = await centreOf(reference)

  // In sight, the same press copies: it is aimed where the reference stands.
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  await page.mouse.up()
  expect(await copiedTexts(page)).toEqual([workItemRef.reference])

  await scrollTitleAway(drawer.locator('.drawer-frame-body'))
  // The fade is held at its very start: the identity still shows in full and the title
  // that takes its place has not come in over it yet.
  const held = await bar.evaluate((node) => {
    const fades = node.getAnimations({ subtree: true })
    for (const fade of fades) {
      fade.pause()
      fade.currentTime = 0
    }
    return fades.length
  })
  expect(held).toBeGreaterThan(0)
  await expect(identity).toHaveCSS('visibility', 'visible')
  await expect(identity).toHaveCSS('opacity', '1')
  await expect(bar.locator('.drawer-frame-pinned-title')).toHaveCSS('visibility', 'hidden')

  await page.mouse.down()
  await page.mouse.up()
  expect(await copiedTexts(page)).toEqual([workItemRef.reference])
})

/**
 * Scrolls the card to its end and comes back the moment the bar has taken the action in,
 * with every fade that started held `into` milliseconds in. Read on the bar's own class,
 * before a frame has passed, so no fade has run on by itself.
 */
function scrollActionIn(body: Locator, into: number) {
  return body.evaluate(
    (scroller, held) =>
      new Promise<number>((done) => {
        const bar = scroller.parentElement?.querySelector('.drawer-frame-bar')
        if (!bar) throw new Error('no bar')
        const observer = new MutationObserver(() => {
          if (!bar.classList.contains('action-away')) return
          observer.disconnect()
          const fades = bar.getAnimations({ subtree: true })
          for (const fade of fades) {
            fade.pause()
            fade.currentTime = held
          }
          done(fades.length)
        })
        observer.observe(bar, { attributes: true, attributeFilter: ['class'] })
        scroller.scrollTo({ top: scroller.scrollHeight })
      }),
    into,
  )
}

test('the pinned title and the reference never read through one another', async ({ page }) => {
  const drawer = await openLongCard(page)
  const bar = drawer.locator('.drawer-frame-bar')
  const identity = bar.locator('.drawer-frame-identity')
  const title = bar.locator('.drawer-frame-pinned-title')
  await expect(identity).toHaveCSS('opacity', '1')
  await expect(title).toHaveCSS('opacity', '0')
  await page.setViewportSize({ width: 390, height: 844 })
  const before = await bar.boundingBox()
  expect(await scrollActionIn(drawer.locator('.drawer-frame-body'), 1)).toBeGreaterThan(0)
  const samples = await bar.evaluate((node) => {
    const old = node.querySelector('.drawer-frame-identity')
    const next = node.querySelector('.drawer-frame-pinned-title')
    if (!old || !next) throw new Error('Both lines must share the same space')
    const fades = node.getAnimations({ subtree: true })
    return [60, 120, 180].map((time) => {
      for (const fade of fades) fade.currentTime = time
      return [Number(getComputedStyle(old).opacity), Number(getComputedStyle(next).opacity)]
    })
  })
  const [leaving, between, entering] = samples
  expect(leaving?.[0]).toBeGreaterThan(0)
  expect(leaving?.[0]).toBeLessThan(1)
  expect(leaving?.[1]).toBe(0)
  expect(between).toEqual([0, 0])
  expect(entering?.[0]).toBe(0)
  expect(entering?.[1]).toBeGreaterThan(0)
  expect(entering?.[1]).toBeLessThan(1)
  expect(await bar.boundingBox()).toEqual(before)
})

test('the action coming into the bar takes no press until it is there to see', async ({ page }) => {
  const drawer = await openLongCard(page)
  const bar = drawer.locator('.drawer-frame-bar')
  const slot = bar.locator('.drawer-frame-action')
  const action = slot.getByRole('button', { name: 'Release', exact: true })
  const releases: unknown[] = []
  await page.route('**/api/planning/work-item/claim', async (route) => {
    releases.push(route.request().postDataJSON())
    await route.fulfill({ json: heldBy('') })
  })
  await page.evaluate(() => {
    const reached: boolean[] = []
    addEventListener(
      'click',
      ({ target }) =>
        reached.push(
          target instanceof Element && target.closest('.drawer-frame-action button') !== null,
        ),
      { capture: true },
    )
    Object.assign(window, { reached })
  })
  const reached = () =>
    page.evaluate(() => [...(window as unknown as { reached: boolean[] }).reached])

  expect(await scrollActionIn(drawer.locator('.drawer-frame-body'), 1)).toBeGreaterThan(0)
  // One millisecond in, the action already counts as shown and nothing of it is to be seen.
  await expect(slot).toHaveCSS('visibility', 'visible')
  expect(Number(await slot.evaluate((node) => getComputedStyle(node).opacity))).toBeLessThan(0.05)
  const at = await centreOf(action)
  await page.mouse.click(at.x, at.y)
  expect(await reached()).toEqual([false])
  expect(releases).toHaveLength(0)

  // Come in, the same press takes it.
  await bar.evaluate((node) => {
    for (const fade of node.getAnimations({ subtree: true })) fade.finish()
  })
  await page.mouse.click(at.x, at.y)
  expect(await reached()).toEqual([false, true])
  await expect
    .poll(() => releases)
    .toEqual([{ author: 'user', id: workItemRef.reference, release: true }])
})

test('a press held on the bar keeps its control through the scroll, and the bar answers after', async ({
  page,
}) => {
  const drawer = await openLongCard(page)
  const bar = drawer.locator('.drawer-frame-bar')
  const reference = bar.getByRole('button', { name: COPY_REFERENCE, exact: true })
  const at = await centreOf(reference)

  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  await scrollTitleAway(drawer.locator('.drawer-frame-body'))
  // However long the press is held, any fade that started under it has run its course.
  await bar.evaluate((node) => {
    for (const fade of node.getAnimations({ subtree: true })) fade.finish()
  })
  await page.mouse.up()
  expect(await copiedTexts(page)).toEqual([workItemRef.reference])

  // Released, the bar says what the scroller has said all along.
  await expect(bar).toHaveClass(/title-away/u)
  await expect(bar.locator('.drawer-frame-pinned-title')).toBeVisible()
})

/** The two parts of the bar that hold a control, and the end of the scroll each shows at. */
const PARTS = [
  { part: 'action', name: 'Release', shownAt: 'end' },
  { part: 'identity', name: COPY_REFERENCE, shownAt: 'start' },
] as const

type Part = (typeof PARTS)[number]

/** Scrolls to where the part shows, or away from it, and holds the bar's fades as they start. */
function turnFades(drawer: Locator, { part, shownAt }: Part, shows: boolean) {
  return drawer.locator('.drawer-frame-body').evaluate(
    (scroller, { toEnd, part }) =>
      new Promise<void>((done) => {
        const bar = scroller.parentElement?.querySelector('.drawer-frame-bar')
        if (!bar) throw new Error('no bar')
        const turned = part === 'action' ? 'action-away' : 'title-away'
        const observer = new MutationObserver(() => {
          if (bar.classList.contains(turned) !== toEnd) return
          observer.disconnect()
          for (const fade of bar.getAnimations({ subtree: true })) fade.pause()
          done()
        })
        observer.observe(bar, { attributes: true, attributeFilter: ['class'] })
        scroller.scrollTo({ top: toEnd ? scroller.scrollHeight : 0 })
      }),
    { part, toEnd: (shownAt === 'end') === shows },
  )
}

const finishFades = (bar: Locator) =>
  bar.evaluate((node) => {
    for (const fade of node.getAnimations({ subtree: true })) fade.finish()
  })

/** The part stands in the bar in full: the identity from the start, the action once scrolled to. */
async function standInFull(drawer: Locator, part: Part) {
  if (part.shownAt === 'end') await turnFades(drawer, part, true)
  await finishFades(drawer.locator('.drawer-frame-bar'))
}

/** Moves the held fades to the first moment the part is drawn as far as `opacity`, and says it. */
function drawnTo(bar: Locator, part: string, opacity: number, rising: boolean) {
  return bar.evaluate(
    (node, given) => {
      const drawn = node.querySelector(`.drawer-frame-${given.part}`)
      if (!drawn) throw new Error('no such part')
      const fades = node.getAnimations({ subtree: true })
      for (let time = 0; time <= 1000; time += 0.25) {
        for (const fade of fades) fade.currentTime = time
        const now = Number(getComputedStyle(drawn).opacity)
        if (given.rising ? now >= given.opacity : now <= given.opacity) return now
      }
      throw new Error('the fade never came there')
    },
    { part, opacity, rising },
  )
}

for (const part of PARTS)
  test(`the ${part.part} turned back while it leaves takes a press once half of it is drawn`, async ({
    page,
  }) => {
    const drawer = await openLongCard(page)
    const bar = drawer.locator('.drawer-frame-bar')
    const control = bar
      .locator(`.drawer-frame-${part.part}`)
      .getByRole('button', { name: part.name, exact: true })
    const releases: unknown[] = []
    await page.route('**/api/planning/work-item/claim', async (route) => {
      releases.push(route.request().postDataJSON())
      await route.fulfill({ json: heldBy('') })
    })
    const pressed = async () => {
      const copies = await copiedTexts(page)
      return releases.length + copies.length
    }

    await standInFull(drawer, part)
    const at = await centreOf(control)
    await turnFades(drawer, part, false)
    // On its way out it takes no press, however much of it still shows.
    expect(await drawnTo(bar, part.part, 0.8, false)).toBeGreaterThan(0.5)
    await page.mouse.click(at.x, at.y)
    expect(await pressed()).toBe(0)
    expect(await drawnTo(bar, part.part, 0.34, false)).toBeGreaterThan(0.2)

    // The reader turns back before it has gone.
    await turnFades(drawer, part, true)
    expect(await drawnTo(bar, part.part, 0.44, true)).toBeLessThan(0.5)
    await page.mouse.click(at.x, at.y)
    expect(await pressed()).toBe(0)
    expect(await drawnTo(bar, part.part, 0.52, true)).toBeLessThan(0.6)
    await page.mouse.click(at.x, at.y)
    await expect.poll(pressed).toBe(1)
  })
