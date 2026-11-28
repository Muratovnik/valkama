/**
 * Live work as the read model carries it, on the whole space's graph: a card
 * an agent's turn works on says «working», one its session holds aside «held», and
 * nothing on the field moves, neither a sign nor a line; the strip above the field
 * offers the switch at every width — and offers none under reduced motion.
 *
 * Served the broad synthetic space with `live_work` for each of its live claims.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { graphRoute } from './chainFixtures.ts'
import { liveSpace } from './served/graphs.ts'
import { spaceAnswer } from './servedAnswers.ts'
import { test } from './test.ts'

/** Holders a live card meets: a name longer than a card, a short one, and a session's. */
const HOLDERS = {
  long: 'an-agent-whose-name-runs-on-past-any-card',
  short: 'codex',
  session: 'claude (session 3f2a9c1e-5b7d-4e2a-9c1f-0a1b2c3d4e5f)',
} as const

/**
 * The suite's space, holding the broad space's work and its live work; with
 * `holder`, every live claim is held under that name.
 */
async function serveLiveSpace(page: Page, { holder = '' } = {}) {
  await installBackend(page)
  await page.route('**/api/planning?*', (route) =>
    route.fulfill(spaceAnswer(new URL(route.request().url()).searchParams, liveSpace(holder))),
  )
}

/**
 * Every animation the document runs on something inside the field, by name: a CSS
 * animation's or transition's own, or the script's id. The whole document's list, so an
 * animation is found wherever its target stands under the field.
 */
const animationsInField = (page: Page) =>
  page.evaluate(() => {
    const field = document.querySelector('.graph-flow')
    if (!field) throw new Error('the field is drawn')
    return document.getAnimations().flatMap((animation) => {
      const target = animation.effect instanceof KeyframeEffect ? animation.effect.target : null
      if (!target || !field.contains(target)) return []
      if (animation instanceof CSSAnimation) return [animation.animationName]
      if (animation instanceof CSSTransition) return [animation.transitionProperty]
      return [animation.id]
    })
  })

for (const width of [1500, 390]) {
  test(`nothing on the field moves while live work is drawn on it at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await serveLiveSpace(page)
    await page.goto(graphRoute({}))
    await expect(page.locator('.graph-canvas.settled')).toBeVisible()
    // The field draws work going on: the working sign on a card, and a line it runs along.
    const working = page.locator('.graph-flow .graph-live[data-live="working"]').first()
    await expect(working).toHaveText('working')
    await expect(working.locator('.session-sign')).toBeVisible()
    await expect(page.locator('.graph-flow .graph-live[data-live="held"]').first()).toHaveText(
      'held',
    )
    await expect(page.locator('.graph-flow .vue-flow__edge.graph-edge.live').first()).toBeAttached()
    // The field eases in once as it settles; past that, nothing inside it runs.
    await expect.poll(() => animationsInField(page)).toEqual([])
  })
}

for (const width of [1500, 390]) {
  test(`the strip offers the switch above the field at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await serveLiveSpace(page)
    await page.goto(graphRoute({}))
    await expect(page.locator('.graph-canvas.settled')).toBeVisible()
    // The switch stands in the strip above the field, at the phone's width too.
    const toggle = page.locator('.graph-legend-place .graph-motion-toggle')
    await expect(toggle).toBeVisible()
    await expect(toggle).toHaveAccessibleName('Stop the motion')
    await toggle.click()
    await expect(toggle).toHaveAccessibleName('Start the motion')
  })
}

test('under reduced motion live work stands still and no switch is offered', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1500, height: 900 })
  await serveLiveSpace(page)
  await page.goto(graphRoute({}))
  await expect(page.locator('.graph-canvas.settled')).toBeVisible()
  await expect(page.locator('.graph-flow .graph-live[data-live="working"]').first()).toBeVisible()
  await expect(page.locator('.graph-motion-toggle')).toHaveCount(0)
  await expect.poll(() => animationsInField(page)).toEqual([])
})

for (const width of [1500, 390]) {
  for (const [kind, holder] of Object.entries(HOLDERS)) {
    test(`every live word stands whole beside a ${kind} holder's name at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 })
      await serveLiveSpace(page, { holder })
      await page.goto(graphRoute({}))
      await expect(page.locator('.graph-canvas.settled')).toBeVisible()
      const owners = page.locator('.graph-flow .flow-node-owner').filter({
        has: page.locator('.graph-live'),
      })
      await expect(owners.first()).toBeVisible()
      const rows = await owners.evaluateAll((elements) =>
        elements.map((owner) => {
          const row = owner.getBoundingClientRect()
          const live = owner.querySelector<HTMLElement>('.graph-live')
          const word = owner.querySelector<HTMLElement>('.graph-live-word')
          const name = owner.querySelector<HTMLElement>('.flow-node-owner-name')
          const box = word?.getBoundingClientRect()
          return {
            state: live?.dataset.live ?? '',
            word: word?.textContent ?? '',
            // The word is whole in its own box and inside the row, which clips.
            wordWhole:
              word !== null &&
              box !== undefined &&
              word.scrollWidth <= word.clientWidth &&
              box.left >= row.left - 0.5 &&
              box.right <= row.right + 0.5,
            // Nothing is cut by the row without an ellipsis of its own.
            rowWhole: owner.scrollWidth <= owner.clientWidth,
            nameShown: name === null ? 0 : name.getBoundingClientRect().width,
          }
        }),
      )
      expect(new Set(rows.map((row) => row.state))).toEqual(
        new Set(['working', 'held', 'waiting', 'quiet', 'asks']),
      )
      expect(rows.filter((row) => !row.wordWhole || !row.rowWhole)).toEqual([])
      // Some of the holder's name stays, enough to know them by.
      expect(Math.min(...rows.map((row) => row.nameShown))).toBeGreaterThan(40)
      // The whole name is still said to a reader.
      await expect(
        page
          .locator('.graph-flow .flow-node-card')
          .filter({ has: page.locator('.graph-live[data-live="quiet"]') })
          .first(),
      ).toHaveAccessibleName(new RegExp(holder.split(' ')[0], 'u'))
    })
  }
}

for (const width of [1500, 390]) {
  test(`the switch answers a pointer across 44 px at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await serveLiveSpace(page)
    await page.goto(graphRoute({}))
    await expect(page.locator('.graph-canvas.settled')).toBeVisible()
    const toggle = page.locator('.graph-legend-place .graph-motion-toggle')
    await expect(toggle).toBeVisible()
    const reach = await toggle.evaluate((button) => {
      const box = button.getBoundingClientRect()
      const [x, y] = [box.left + box.width / 2, box.top + box.height / 2]
      // Just inside each corner of a 44 px square round the glyph.
      return [
        [-21, -21],
        [21, -21],
        [-21, 21],
        [21, 21],
      ].map(
        ([dx, dy]) =>
          document.elementFromPoint(x + dx, y + dy)?.closest('.graph-motion-toggle') === button,
      )
    })
    expect(reach).toEqual([true, true, true, true])
  })
}
