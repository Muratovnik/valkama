/**
 * The end of a triage review. Deciding on the last finding closes its card and empties the
 * filtered board as soon as the store confirms it, without waiting for the space to be read
 * again: the tile the card was opened from goes with it, and the keyboard goes on from the
 * words that say nothing is left rather than from the top of the page.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { BACKLOG } from './boardFixtures.ts'
import { boardRoute } from './boardPage.ts'
import { shownTiles } from './filterPage.ts'
import { workItem, workItemRef } from './planningFixtures.ts'
import { test } from './test.ts'

const SEEN_AT = '2026-11-18T10:00:00Z'

/** A space whose one finding waits for the review; `held` keeps its next read from answering. */
async function openReview(page: Page) {
  let seen = false
  let answer: (() => void) | undefined
  const held = new Promise<void>((resolve) => {
    answer = resolve
  })
  const finding = <Item extends object>(item: Item) => ({
    ...item,
    state: BACKLOG,
    claim_ref: '',
    claim_state: null,
    triage_stack: seen ? { seen_at: SEEN_AT, seen_by: 'user' } : { seen_at: null, seen_by: null },
  })
  await installBackend(page, {
    card: (read) => ({ ...finding(read), claim: null }),
    space: (model) => ({
      ...model,
      work_items: (model.work_items as { reference: string }[]).map((item) =>
        item.reference === workItemRef.reference ? finding(item) : item,
      ),
    }),
  })
  await page.route('**/api/planning/work-item/apply', async (route) => {
    seen = true
    await page.route('**/api/planning?*', async (read) => {
      await held
      await read.fallback()
    })
    await route.fulfill({
      json: {
        work_item_id: workItem.work_item_id,
        applied: { triage_seen: { seen_at: SEEN_AT } },
      },
    })
  })
  await page.goto(boardRoute({ triage: true }))
  await expect.poll(() => shownTiles(page)).toEqual([workItemRef.reference])
  return () => answer?.()
}

for (const width of [1440, 390]) {
  test(`at ${width}px the last finding leaves at once and focus lands on the emptied queue`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    const release = await openReview(page)
    await page.locator(`li[data-reference="${workItemRef.reference}"] .work-item-tile`).click()
    await page.getByRole('button', { name: /^Keep in/u }).press('Enter')
    await expect.poll(() => shownTiles(page)).toEqual([])
    const over = page.locator('.workspace-stage .data-empty').and(page.getByRole('status'))
    await expect(over).toContainText('No tasks match these filters')
    await expect(over).toBeFocused()
    // The space read again says the same, and moves neither the board nor the focus.
    const read = page.waitForResponse('**/api/planning?*')
    release()
    await read
    await expect.poll(() => shownTiles(page)).toEqual([])
    await expect(over).toBeFocused()
  })
}
