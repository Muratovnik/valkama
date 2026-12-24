/**
 * The marks of the person's messages down the side of a conversation: a press goes to a message,
 * loaded or not, the mark of the turn on screen is lit, and a panel with no room beside the
 * column has no marks.
 *
 * Served a conversation of eight turns, each answered at length, of which a read brings two.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { openFirstConversation } from './conversationReading.ts'
import { openCard } from './openSessionPage.ts'
import { transcriptFixture } from './sessionTranscriptFixture.ts'
import { test } from './test.ts'

const TURNS = 8
const PAGE = 2
/** The journal names an entry by its line and its part. */
const asked = (turn: number) => `${turn * 10}.0`

const turnsFrom = (first: number) =>
  Array.from({ length: PAGE }, (_, index) => first + index).flatMap((turn) => [
    { id: asked(turn), kind: 'user', text: `Question ${turn}` },
    {
      id: `${turn * 10 + 1}.0`,
      kind: 'assistant',
      final: true,
      text: Array.from({ length: 40 }, (_, line) => `Answer ${turn}, line ${line + 1}.`).join(
        '\n\n',
      ),
    },
  ])

const replies = Array.from({ length: TURNS }, (_, index) => ({
  id: asked(index + 1),
  text: `**Question** ${index + 1}`,
  answer: `Answer ${index + 1}, line 1.`,
  from: `at:${index + 1}`,
}))

/** Pages by the cursor asked for: `at:N` opens at turn N, `before:N` and `after:N` go on from it. */
async function open(page: Page, width: number) {
  await openCard(page, { locale: 'en', width })
  await page.setViewportSize({ width, height: 900 })
  await transcriptFixture(page, false, 0, replies)
  const read: string[] = []
  await page.route('**/api/session-transcript?**', (route) => {
    const query = new URL(route.request().url()).searchParams
    if (query.has('progress') || query.has('replies')) return route.fallback()
    const cursor = query.get('before') ?? query.get('after') ?? 'latest'
    read.push(cursor)
    const turn = Number(cursor.split(':')[1] ?? TURNS - PAGE + 1)
    const first = cursor.startsWith('before') ? turn - PAGE : turn
    const ended = first + PAGE > TURNS
    return route.fulfill({
      json: {
        state: 'ready',
        entries: first > TURNS ? [] : turnsFrom(Math.max(first, 1)),
        before: first > 1 ? `before:${first}` : null,
        after: `after:${Math.min(first + PAGE, TURNS + 1)}`,
        live: false,
        has_newer: !ended,
        skipped: 0,
      },
    })
  })
  const panel = await openFirstConversation(page)
  // A finished answer longer than the view opens at its first line.
  await expect(panel.getByText('Answer 8, line 1.', { exact: true })).toBeInViewport()
  const rail = panel.getByRole('navigation', { name: 'Your messages', includeHidden: true })
  await expect(rail.getByRole('button', { includeHidden: true })).toHaveCount(TURNS)
  const row = (turn: number) => panel.locator(`[data-transcript-entry="${asked(turn)}"]`)
  return { panel, rail, read, row }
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
