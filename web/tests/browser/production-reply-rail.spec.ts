/**
 * The marks of the person's messages down the side of a conversation: a press goes to a message,
 * loaded or not, the mark of the turn on screen is lit, and a panel with no room beside the
 * column has no marks.
 *
 * Served a conversation of eight turns, each answered at length, of which a read brings two.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { asked, openPaged, TURNS } from './pagedConversation.ts'
import { test } from './test.ts'

async function open(page: Page, width: number) {
  const { entry, panel, read } = await openPaged(page, { width })
  const rail = panel.getByRole('navigation', { name: 'Your messages', includeHidden: true })
  await expect(rail.getByRole('button', { includeHidden: true })).toHaveCount(TURNS)
  return { panel, rail, read, row: (turn: number) => entry(asked(turn)) }
}

test('a mark leads to a message of the person, loaded or not, and lights while its turn is on screen', async ({
  page,
}) => {
  const { panel, rail, read, row } = await open(page, 1920)
  const mark = (turn: number) => rail.getByRole('button', { name: `Question ${turn}`, exact: true })
  await expect(rail).toBeVisible()
  // The long answer on screen keeps the mark of its question lit, and no other.
  await expect(rail.locator('[aria-current]')).toHaveCount(1)
  await expect(mark(8)).toHaveAttribute('aria-current', 'true')

  await mark(7).click()
  await expect(row(7)).toBeFocused()
  await expect(row(7)).toBeInViewport()
  await expect(mark(7)).toHaveAttribute('aria-current', 'true')
  await expect(mark(8)).not.toHaveAttribute('aria-current')
  expect(read.filter((cursor) => cursor.startsWith('at:'))).toEqual([])

  await expect(row(2)).toHaveCount(0)
  await mark(2).click()
  await expect(row(2)).toBeFocused()
  await expect(row(2)).toBeInViewport()
  await expect(mark(2)).toHaveAttribute('aria-current', 'true')
  expect(read.filter((cursor) => cursor.startsWith('at:'))).toEqual(['at:2'])

  await panel.getByRole('button', { name: /^Go to latest/u }).click()
  await expect(panel.getByText('Answer 8, line 40.')).toBeInViewport()
})

test('the marks are one stop of Tab, and the arrows bring up how a message and its answer begin', async ({
  page,
}) => {
  const { rail } = await open(page, 1920)
  const stop = rail.locator('button[tabindex="0"]')
  await expect(stop).toHaveCount(1)
  await stop.focus()
  await expect(rail).toContainText('Question 8Answer 8, line 1.')
  await page.keyboard.press('ArrowUp')
  await expect(rail.getByRole('button', { name: 'Question 7', exact: true })).toBeFocused()
  await expect(rail).toContainText('Question 7Answer 7, line 1.')
  await expect(stop).toHaveCount(1)
})

test('a panel with no room beside the column has no marks', async ({ page }) => {
  const { rail } = await open(page, 1280)
  await expect(rail).toBeHidden()
})
