/**
 * Where a card's parts stand by the card's own width, in the built app: how long a line of its
 * text runs, its properties under the title, and the one edge everything starts on.
 * The oracle is DESIGN.md: one column of 688px in the middle of the card, whose line holds about
 * 80 characters, the text, a table and a code sample alike as wide as it, and the inset of the
 * sections, 20px and 12 in a narrow panel.
 */
import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import { box, openCard } from './cardHeadPage.ts'
import { IN_VSCODE } from './openSessionFixtures.ts'
import { test } from './test.ts'
import { drawnLines } from './textLines.ts'

const WORDS =
  'Разбор держит отступы, списки и сноски одного текста в том порядке, как их написали. '
const TEXT = [
  WORDS.repeat(5),
  `- ${WORDS.repeat(3)}`,
  '',
  '| Клиент | Списки | С меткой |',
  '| --- | --- | --- |',
  '| Первый | 1412 | 17 |',
  '',
  '```',
  `run ${'--flag=value '.repeat(20)}`,
  '```',
].join('\n')

/** The longest drawn line of the description's words, and its table and code against the column. */
function reading(drawer: Locator) {
  return drawer.locator('.description-copy').evaluate((copy) => {
    const lines = new Map<number, number>()
    const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.parentElement?.closest('table, pre')) continue
      const range = document.createRange()
      for (let at = 0; at < (node.textContent ?? '').length; at += 1) {
        range.setStart(node, at)
        range.setEnd(node, at + 1)
        const top = Math.round(range.getBoundingClientRect().top)
        lines.set(top, (lines.get(top) ?? 0) + 1)
      }
    }
    const width = (selector: string) => copy.querySelector(selector)?.getBoundingClientRect().width
    return {
      column: copy.getBoundingClientRect().width,
      code: width('pre'),
      longest: Math.max(...lines.values()),
      paragraph: width('p'),
      table: width('table'),
    }
  })
}

for (const [width, filled] of [
  [1600, 70],
  [1440, 70],
  [1024, 70],
  [390, 30],
] as const)
  test(`a card’s text, table and code share one column of a readable line at ${width}px`, async ({
    page,
  }) => {
    const drawer = await openCard(page, 'ru', width, { description: TEXT })
    const { code, column, longest, paragraph, table } = await reading(drawer)
    expect(column).toBeLessThanOrEqual(688)
    // About 80: a line of narrow letters holds a few more.
    expect(longest).toBeLessThanOrEqual(88)
    // The words are long enough to fill the line wherever the card has room for it.
    expect(longest).toBeGreaterThan(filled)
    for (const part of [paragraph, table, code]) expect(part).toBeCloseTo(column, 0)
  })

const NINE = Array.from({ length: 9 }, (_, at) => at + 1)
const WIDE_TABLE = [
  WORDS,
  '',
  NINE.map((at) => `| Столбец номер ${at} `).join(''),
  NINE.map(() => '| --- ').join(''),
  NINE.map((at) => `| значение ${at} `).join(''),
].join('\n')

for (const [width, past] of [
  [1600, true],
  [390, false],
] as const)
  test(`a table wider than the text runs on into the card's empty margin only where there is one, at ${width}px`, async ({
    page,
  }) => {
    const drawer = await openCard(page, 'ru', width, { description: WIDE_TABLE })
    const copy = await box(drawer.locator('.description-copy'))
    const frame = await box(drawer.locator('.description-copy .rich-table-frame'))
    const card = await box(drawer)
    expect(frame.x).toBeCloseTo(copy.x, 0)
    expect(frame.width > copy.width + 40).toBe(past)
    // The room it takes is the margin's: it ends clear of the card's edge, which nothing pushes.
    expect(frame.x + frame.width).toBeLessThanOrEqual(card.x + card.width - 12)
  })

/** Where a fact's name, the section's words and the card's own edges stand. */
async function places(drawer: Locator) {
  const name = (fact: string) => box(drawer.locator(`[data-fact="${fact}"] .card-row-label`))
  return {
    card: await box(drawer),
    priority: await name('priority'),
    state: await name('state'),
    tabs: await box(drawer.getByRole('tablist').first()),
    text: await box(drawer.locator('.description-copy')),
    title: await box(drawer.getByRole('heading', { level: 2 }).first()),
  }
}

for (const [width, inset] of [
  [1920, 20],
  [1440, 20],
  [1024, 20],
  [390, 12],
] as const)
  test(`properties stand under the title one under another, over the tabs, at ${width}px`, async ({
    page,
  }) => {
    const drawer = await openCard(page, 'ru', width, { description: TEXT, unblocked: true })
    const facts = drawer.locator('.card-row')
    await expect(facts.nth(2)).toBeAttached()
    const { card, tabs, text, title } = await places(drawer)
    const names = await facts
      .locator('.card-row-label')
      .evaluateAll((labels) => labels.map((label) => label.getBoundingClientRect().toJSON()))
    expect(names.length).toBeGreaterThanOrEqual(4)
    expect(names[0].top).toBeGreaterThan(title.bottom)
    for (const [index, name] of names.entries()) {
      // The column stands in the middle of a card wider than it.
      expect(name.left - card.x).toBeCloseTo(Math.max(inset, (card.width - 688) / 2), 0)
      expect(name.top).toBeGreaterThanOrEqual(names[index - 1]?.bottom ?? 0)
      expect(name.bottom).toBeLessThan(tabs.y)
    }
    // Nothing stands beside the text: it has the card's width to itself.
    expect(text.y).toBeGreaterThan(tabs.bottom)
  })

for (const width of [1600, 1440])
  test(`the holder's name stands whole on one line at ${width}px`, async ({ page }) => {
    const drawer = await openCard(page, 'ru', width, {
      held: `claude agent a28448b71e9c4d203 (session ${IN_VSCODE})`,
      unblocked: true,
    })
    const name = drawer.locator('.card-holder-name')
    // By the conversation's title, and never by the id the record was signed with.
    await expect(name).toHaveText('Review notes')
    expect(await drawnLines(name)).toHaveLength(1)
    expect(await name.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThan(1)
  })

/** A session at work under the goal, as the card's read lists it. */
const working = (at: number) => {
  const session = `0f1e2d3c-4b5a-4968-8778-00000000000${at}`
  return {
    session,
    client: 'claude-code',
    label: `claude (session ${session})`,
    holds: [],
    follows: false,
    last_seen: '2026-04-04T10:17:00Z',
  }
}

test('a goal on a phone starts every part on one edge, and its date stands in its bar', async ({
  page,
}) => {
  const drawer = await openCard(page, 'ru', 390, {
    kind: 'goal',
    timing: { last_activity_at: '2026-04-04T10:17:00Z', state_since: '2026-02-05T10:17:00Z' },
    participants: [working(1), working(2)],
  })
  const date = drawer.locator('time[datetime="2026-04-04T10:17:00Z"]')
  await expect(date).toBeVisible()
  const { card, state, title } = await places(drawer)
  const when = await box(date)
  expect(title.x - card.x).toBe(12)
  expect(state.x).toBe(title.x)
  // The date ends the line that says which goal it is, right before the bar's controls.
  const controls = await box(drawer.locator('[data-drawer-controls]'))
  expect(when.right).toBeLessThanOrEqual(controls.x)
  expect(controls.x - when.right).toBeLessThanOrEqual(16)
  expect(when.bottom).toBeLessThanOrEqual(title.y)

  // A comma follows the name it ends, with no control's room between them.
  const people = drawer.locator('[data-participant]')
  await expect(people).toHaveCount(2)
  const room = await people.first().evaluate((person) => {
    const walker = document.createTreeWalker(person, NodeFilter.SHOW_TEXT)
    const range = document.createRange()
    let end = Number.NaN
    for (let node = walker.nextNode(); node; node = walker.nextNode())
      for (let at = 0; at < (node.textContent ?? '').length; at += 1) {
        const sign = node.textContent?.[at] ?? ''
        range.setStart(node, at)
        range.setEnd(node, at + 1)
        const box = range.getBoundingClientRect()
        if (sign === ',') return box.left - end
        if (sign.trim() && box.width > 1) end = box.right
      }
    return Number.NaN
  })
  expect(room).toBeLessThan(2)
})
