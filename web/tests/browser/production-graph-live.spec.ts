/**
 * Live work as the read model carries it, on the whole space's graph: a card
 * an agent's turn works on says «working», one its session holds aside «held», and
 * nothing on the field moves but the dots that run along a line work goes on along
 * (`production-graph-live-flow.spec.ts`): no sign, no ring and no line.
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
 * animation's or transition's own, or the script's id; a dot that runs along a live line
 * (`data-flow-line`) as `dot`. The whole document's list, so an animation is found wherever
 * its target stands under the field.
 */
const animationsInField = (page: Page) =>
  page.evaluate(() => {
    const field = document.querySelector('.graph-flow')
    if (!field) throw new Error('the field is drawn')
    return document.getAnimations().flatMap((animation) => {
      const target = animation.effect instanceof KeyframeEffect ? animation.effect.target : null
      if (!target || !field.contains(target)) return []
      if (target instanceof HTMLElement && target.dataset.flowLine !== undefined) return ['dot']
      if (animation instanceof CSSAnimation) return [animation.animationName]
      if (animation instanceof CSSTransition) return [animation.transitionProperty]
      return [animation.id]
    })
  })

/**
 * What moves inside the field: the animations of anything but a dot by name, and how many of
 * its dots stand without a run. Whether a line in sight carries dots, and how they run, is
 * `production-graph-live-flow.spec.ts`'s: at a phone's width the field opens at the drawing's
 * beginning and goes no further out, so no live line need stand in sight here.
 */
async function motionInField(page: Page) {
  const moving = await animationsInField(page)
  const dots = await page.locator('[data-flow-line]').count()
  const running = moving.filter((name) => name === 'dot').length
  return { others: moving.filter((name) => name !== 'dot'), still: dots - running }
}

for (const width of [1500, 390]) {
  test(`nothing on the field moves but the dots of work going on at ${width}px`, async ({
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
    // The field eases in once as it settles; past that, nothing inside it runs but a dot, and
    // every dot it draws runs.
    await expect.poll(() => motionInField(page)).toEqual({ others: [], still: 0 })
  })
}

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
