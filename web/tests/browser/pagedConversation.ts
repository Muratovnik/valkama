/**
 * A conversation served by pages: eight turns, each a short question and a long answer, of which a
 * read brings two. A page is asked for by its cursor: `at:N` opens at turn N, `before:N` and
 * `after:N` go on from it.
 *
 * The server's find is played over the same turns: the messages that hold the words, each with the
 * cursor that opens the conversation at it.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { conversations, openFirstConversation } from './conversationReading.ts'
import { openCard } from './openSessionPage.ts'
import { transcriptFixture } from './sessionTranscriptFixture.ts'

export const TURNS = 8
const PAGE = 2
const LINES = 40

/** The journal names an entry by its line and its part. */
export const asked = (turn: number) => `${turn * 10}.0`
export const answered = (turn: number) => `${turn * 10 + 1}.0`

const answerOf = (turn: number) =>
  Array.from({ length: LINES }, (_, line) => `Answer ${turn}, line ${line + 1}.`).join('\n\n')

/** What is asked in a turn, where it is not «Question N». */
type Questions = Readonly<Record<number, string>>

const turnsFrom = (questions: Questions, first: number, count = PAGE) =>
  Array.from({ length: count }, (_, index) => first + index).flatMap((turn) => [
    { id: asked(turn), kind: 'user', text: questions[turn] ?? `Question ${turn}` },
    { id: answered(turn), kind: 'assistant', final: true, text: answerOf(turn) },
  ])

const replies = Array.from({ length: TURNS }, (_, index) => ({
  id: asked(index + 1),
  text: `**Question** ${index + 1}`,
  answer: `Answer ${index + 1}, line 1.`,
  from: `at:${index + 1}`,
}))

const holding = (questions: Questions, words: string) =>
  turnsFrom(questions, 1, TURNS)
    .filter(({ text }) => text.toLowerCase().includes(words.toLowerCase()))
    .map(({ id }) => ({ id, from: `at:${Math.floor(Number.parseFloat(id) / 10)}` }))

interface Opened {
  width: number
  height?: number
  locale?: 'en' | 'ru'
  questions?: Questions
}

/** The conversation in a tab of its own, at its last answer; `read` lists the cursors asked for. */
export async function openPaged(
  page: Page,
  { height = 900, locale = 'en', questions = {}, width }: Opened,
) {
  await openCard(page, { locale, width })
  await page.setViewportSize({ width, height })
  await transcriptFixture(page, false, 0, replies)
  const read: string[] = []
  await page.route('**/api/session-transcript?**', (route) => {
    const query = new URL(route.request().url()).searchParams
    if (query.has('progress') || query.has('replies')) return route.fallback()
    const words = query.get('find')
    if (words !== null) {
      const matches = holding(questions, words)
      return route.fulfill({ json: { state: 'ready', total: matches.length, matches } })
    }
    const cursor = query.get('before') ?? query.get('after') ?? 'latest'
    read.push(cursor)
    const turn = Number(cursor.split(':')[1] ?? TURNS - PAGE + 1)
    const first = cursor.startsWith('before') ? turn - PAGE : turn
    const ended = first + PAGE > TURNS
    return route.fulfill({
      json: {
        state: 'ready',
        entries: first > TURNS ? [] : turnsFrom(questions, Math.max(first, 1)),
        before: first > 1 ? `before:${first}` : null,
        after: `after:${Math.min(first + PAGE, TURNS + 1)}`,
        live: false,
        has_newer: !ended,
        skipped: 0,
      },
    })
  })
  const labels = conversations.find((words) => words.locale === locale) ?? conversations[0]
  const panel = await openFirstConversation(page, labels)
  // A finished answer longer than the view opens at its first line.
  await expect(panel.getByText(`Answer ${TURNS}, line 1.`, { exact: true })).toBeInViewport()
  const entry = (id: string) => panel.locator(`[data-transcript-entry="${id}"]`)
  return { entry, panel, read }
}
