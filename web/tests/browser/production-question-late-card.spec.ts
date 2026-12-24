/**
 * A question of the kinds that show their task's card over the answers, in the built app with that
 * card slow to arrive: the answers come with it, in the place they keep, and are never drawn first
 * to move away from under the hand. A list of many questions reads the card of the one on show.
 * The first read of the card is the only one they wait for: the reads that follow each refresh of
 * the list take away neither them nor a card already here.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningSpaceEntity } from '@/shared/api/platformPlanningRefs.ts'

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

for (const purpose of ['goal', 'task'] as const) {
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

/**
 * A review whose files were marked read before its commits changed: the one question that reads
 * its card again with the list. The reads are answered as `answer` says at the time.
 */
async function openReview(page: Page, answer: () => 'fail' | 'hold' | 'serve') {
  let reads = 0
  const review = ofPurpose('review')
  const { resource_id: space } = planningSpaceEntity(review.target.space_ref)
  await page.addInitScript(([key, mark]) => localStorage.setItem(key, mark), [
    `valkama:review:1:${JSON.stringify([space, review.request.work_item_id])}`,
    JSON.stringify({ commits: ['["demo","an earlier commit"]'], complete: [], files: [] }),
  ] as const)
  const { section } = await openKinds(page, [review], 1280, {
    nativeClock: true,
    press: async (rail) => {
      await page.route('**/api/modules/planning/work-item?*', async (route) => {
        reads += 1
        const how = answer()
        if (how === 'serve') await route.fallback()
        if (how === 'fail') await route.fulfill({ status: 503, json: {} })
      })
      await rail.click()
    },
  })
  const card = section.locator('.request-card')
  return {
    foot: card.locator('.request-foot'),
    subject: card.locator('[data-kind-subject]'),
    warning: card.locator('[data-review-warning="changed"]'),
    /** The list is read again, as when the window comes back to the front, and the card with it. */
    again: async () => {
      const before = reads
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect.poll(() => reads).toBeGreaterThan(before)
    },
  }
}

test('a review whose card could not be read keeps its answers while it is read again', async ({
  page,
}) => {
  let how: 'fail' | 'hold' | 'serve' = 'fail'
  const { again, foot, subject, warning } = await openReview(page, () => how)
  await expect(foot).toBeVisible()
  await expect(subject.getByRole('status')).toBeVisible()
  const unread = 'The card could not be read.'
  how = 'hold'
  await again()
  // Out for longer than a wait takes to be shown, it still takes nothing away.
  await expect(foot).toBeVisible()
  await expect(subject.getByRole('status')).toHaveText(unread)
  how = 'serve'
  await again()
  await expect(warning).toBeVisible()
  await expect(subject.getByText(unread)).toHaveCount(0)
  await expect(foot).toBeVisible()
})

test('a card already read outlives a later read that fails', async ({ page }) => {
  let how: 'fail' | 'serve' = 'serve'
  const { again, foot, subject, warning } = await openReview(page, () => how)
  await expect(warning).toBeVisible()
  const top = () => foot.evaluate((node) => Math.round(node.getBoundingClientRect().top))
  const before = await top()
  how = 'fail'
  await again()
  await again()
  await expect(warning).toBeVisible()
  await expect(subject.getByText('The card could not be read.')).toHaveCount(0)
  expect(await top()).toBe(before)
})

test('the answers of a review wait for no card, which it does not read', async ({ page }) => {
  const reads: string[] = []
  const { section } = await openKinds(page, [ofPurpose('review')], 1280, {
    nativeClock: true,
    press: async (rail) => {
      await page.route('**/api/modules/planning/work-item?*', (route) => {
        reads.push(route.request().url())
        return route.fallback()
      })
      await rail.click()
    },
  })
  const card = section.locator('.request-card')
  await expect(card.locator('.request-prompt')).toHaveText('The review question')
  await expect(card.locator('.request-foot')).toBeVisible()
  // The list is read again as the window comes back to the front, and still no card with it.
  const again = page.waitForResponse('**/api/modules/planning/requests?**')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await again
  await expect(card.locator('.request-foot')).toBeVisible()
  expect(reads).toEqual([])
})
