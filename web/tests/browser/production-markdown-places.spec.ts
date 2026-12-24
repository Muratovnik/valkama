/**
 * One Markdown source is set alike wherever it is read: in a card's description, in an agent's
 * message and in a file of the project. Each line of the source is found by its own first word,
 * and its type and its distance to the line before are read off the page.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { openFirstConversation } from './conversationReading.ts'
import { addressOf, installDocuments } from './documentPageSurface.ts'
import { motionsEnded } from './frames.ts'
import { openCard } from './openSessionPage.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'
import { transcriptFixture } from './sessionTranscriptFixture.ts'
import { test } from './test.ts'

const LINES = [
  'Alpha',
  'Bravo',
  'Charlie',
  'Delta',
  'Echo',
  'Foxtrot',
  'Golf',
  'Hotel',
  'India',
  'Juliet',
  'Kilo',
  'Lima',
]
const SOURCE = [
  'Alpha words of a paragraph.',
  // A title that begins a file stands in its page's head, so this one comes later.
  '# Bravo title',
  'Charlie words of the next one.',
  '## Delta heading',
  'Echo words under it.',
  '- Foxtrot item\n- Golf item\n  - Hotel item below it',
  '```text\nIndia code\n```',
  '### Juliet heading',
  '> Kilo quoted',
  'Lima last words.',
].join('\n\n')

/** The type each line is set in, and how far its words stand below those of the line before. */
const setIn = (place: Locator) =>
  place.evaluate((root, words) => {
    const lineOf = (word: string) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      for (let text = walker.nextNode(); text; text = walker.nextNode())
        if (text.textContent?.trimStart().startsWith(`${word} `)) return text
      throw new Error(`«${word}» is not drawn`)
    }
    const drawn = words.map((word) => {
      const text = lineOf(word)
      const range = document.createRange()
      range.selectNodeContents(text)
      const { fontFamily, fontSize, fontWeight, lineHeight } = getComputedStyle(
        text.parentElement as Element,
      )
      const { bottom, top } = range.getBoundingClientRect()
      return { word, bottom, top, type: [fontSize, lineHeight, fontWeight, fontFamily].join(' ') }
    })
    return drawn.map(({ top, type, word }, index) => ({
      word,
      type,
      below: index ? Math.round(top - drawn[index - 1].bottom) : 0,
    }))
  }, LINES)

async function inDescription(page: Page) {
  await installBackend(page, { card: (read) => ({ ...read, description: SOURCE }) })
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      entity: planningWorkItemEntity(workItemRef),
    }),
  )
  const card = page.locator('.drawer')
  await expect(card.getByText('Lima last words.')).toBeAttached()
  await motionsEnded(card)
  return setIn(card)
}

async function inConversation(page: Page) {
  await openCard(page, { locale: 'en', width: 1600 })
  await transcriptFixture(page)
  await page.route('**/api/session-transcript?**', (route) => {
    const query = new URL(route.request().url()).searchParams
    if (query.has('progress') || query.has('replies')) return route.fallback()
    return route.fulfill({
      json: {
        state: 'ready',
        entries: [{ id: 'answer', kind: 'assistant', final: true, text: SOURCE }],
        before: null,
        after: 'tail',
        live: false,
        skipped: 0,
      },
    })
  })
  const panel = await openFirstConversation(page)
  await expect(panel.getByText('Lima last words.')).toBeVisible()
  await motionsEnded(panel)
  return setIn(panel)
}

async function inFile(page: Page) {
  await installBackend(page)
  await installDocuments(page)
  await page.route('**/api/documents/read*', (route) =>
    route.fulfill({
      json: {
        project: 'demo',
        path: 'docs/plan.md',
        markdown: SOURCE,
        size: SOURCE.length,
        modified_at: '2026-11-03T15:12:09Z',
        revision: '9f2c41d0a7b3e655',
      },
    }),
  )
  await page.goto(addressOf('docs/plan.md'))
  const text = page.locator('.document-text')
  await expect(text.getByText('Lima last words.')).toBeVisible()
  return setIn(text)
}

test('one source has the same type and the same gaps in a description, a conversation and a file', async ({
  context,
  page,
}) => {
  const description = await inDescription(page)
  expect(description).toHaveLength(LINES.length)
  const paragraph = description.find(({ word }) => word === 'Alpha')
  expect(paragraph?.type).toMatch(/^15px 24px 400 /u)
  // The source sets some lines apart: a heading by its weight, a block by more room than an item.
  expect(new Set(description.map(({ type }) => type)).size).toBeGreaterThan(2)
  expect(new Set(description.map(({ below }) => below)).size).toBeGreaterThan(2)

  expect(await inConversation(await context.newPage())).toEqual(description)
  expect(await inFile(await context.newPage())).toEqual(description)
})
