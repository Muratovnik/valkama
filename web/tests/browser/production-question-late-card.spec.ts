/**
 * A question of the kinds that show their task's card over the answers, in the built app with that
 * card slow to arrive: the answers come with it, in the place they keep, and are never drawn first
 * to move away from under the hand. A list of many questions reads the card of the one on show.
 */
import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import { ofPurpose, openKinds } from './questionKindsPage.ts'
import { test } from './test.ts'

/** The top of the answers in every frame that draws them from now on, read with `tops`. */
async function watchAnswers(card: Locator) {
  const seen = await card.evaluateHandle((node) => {
    const tops: number[] = []
    function look() {
      const foot = node.querySelector<HTMLElement>('.request-foot')
      if (foot?.checkVisibility()) tops.push(Math.round(foot.getBoundingClientRect().top))
      requestAnimationFrame(look)
    }
    look()
    return tops
  })
  return () => seen.jsonValue()
}

for (const purpose of ['goal', 'review', 'task'] as const) {
  test(`the answers of a ${purpose} stand where they first appear, however late its card comes`, async ({
    page,
  }) => {
    let arrive: (() => void) | undefined
    const arrived = new Promise<void>((resolve) => {
      arrive = resolve
    })
    const reads: string[] = []
    const shown = ofPurpose(purpose)
    // Each on a task of its own, so that reading the card of any of them shows among the reads.
    const others = Array.from({ length: 99 }, (_, index) => {
      const reference = `MAIN-${500 + index}`
      const entry = ofPurpose(purpose, {
        reference,
        prompt: `Another ${index}`,
        created_at: '2026-10-01T00:00:00Z',
      })
      entry.target.reference = reference
      return entry
    })
    const { section } = await openKinds(page, [shown, ...others], 1280, {
      nativeClock: true,
      press: async (rail) => {
        await page.route('**/api/modules/planning/work-item?*', async (route) => {
          reads.push(route.request().url())
          await arrived
          await route.fallback()
        })
        await rail.click()
      },
    })
    const card = section.locator('.request-card')
    await expect(card.locator('.request-prompt')).toHaveText(`The ${purpose} question`)
    const tops = await watchAnswers(card)
    const subject = card.locator('[data-kind-subject]')
    await expect(subject.getByRole('status')).toHaveText('Loading')
    await expect(card.locator('.request-foot')).toBeHidden()

    arrive?.()
    await expect(card.locator('.request-foot')).toBeVisible()
    await expect(subject.locator('[data-kind-part]').first()).toBeVisible()
    // Long enough after the card for whatever else it brings, a task's goal, to have come.
    const frames = async () => {
      const { length } = await tops()
      return length
    }
    await expect.poll(frames).toBeGreaterThan(30)
    expect(new Set(await tops()).size).toBe(1)
    expect(reads).not.toEqual([])
    expect(reads.filter((url) => !url.includes(shown.target.reference))).toEqual([])
  })
}
