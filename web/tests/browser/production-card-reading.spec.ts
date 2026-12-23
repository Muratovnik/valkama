/**
 * Where a card's parts stand by the card's own width, in the built app: how long a line of its
 * text runs, its properties beside the text or over it, and the one edge everything starts on.
 * The oracle is DESIGN.md: 80 characters a line at most, a table and a code sample at the column's
 * width, and the inset of the sections, 20px and 12 in a narrow panel.
 */
import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import { box, openCard } from './cardHeadPage.ts'
import { IN_VSCODE } from './openSessionFixtures.ts'
import { test } from './test.ts'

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
      table: width('table'),
    }
  })
}

for (const [width, filled] of [
  [1600, 65],
  [1440, 65],
  [1024, 65],
  [390, 30],
] as const)
  test(`a line of a card’s text holds 80 characters at most, at ${width}px, and a table its column`, async ({
    page,
  }) => {
    const drawer = await openCard(page, 'ru', width, { description: TEXT })
    const { code, column, longest, table } = await reading(drawer)
    expect(longest).toBeLessThanOrEqual(80)
    // The words are long enough to fill the line wherever the card has room for it.
    expect(longest).toBeGreaterThan(filled)
    expect(table).toBeCloseTo(column, 0)
    expect(code).toBeCloseTo(column, 0)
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

test('properties stand beside the text on a wide card and over it on a narrow one', async ({
  page,
}) => {
  const drawer = await openCard(page, 'ru', 1600, { description: TEXT, unblocked: true })
  const beside = async () => {
    const { priority, state, text, title } = await places(drawer)
    expect(priority.x).toBeGreaterThan(text.right)
    expect(state.x).toBe(priority.x)
    expect(state.y).toBeGreaterThan(priority.bottom)
    // They start with the title, not under it.
    expect(priority.y).toBeLessThan(title.bottom)
  }
  /** Over the tabs, on the card's edge; whether the first two facts share a line. */
  const above = async (inset = 20) => {
    const { card, priority, state, tabs } = await places(drawer)
    expect(priority.x - card.x).toBe(inset)
    expect(state.bottom).toBeLessThan(tabs.y)
    return Math.abs(state.y - priority.y) < 2
  }
  await beside()
  await page.setViewportSize({ width: 1440, height: 900 })
  await beside()

  // The card decides and not the window: held to a panel's width, it is a narrow one.
  await page.setViewportSize({ width: 1600, height: 1000 })
  await drawer.evaluate((card) => {
    card.style.maxWidth = '700px'
  })
  expect(await above()).toBe(true)
  await drawer.evaluate((card) => {
    card.style.maxWidth = ''
  })
  await beside()

  await page.setViewportSize({ width: 1024, height: 768 })
  expect(await above()).toBe(true)
  await page.setViewportSize({ width: 390, height: 844 })
  await above(12)
})

for (const width of [1600, 1440])
  test(`the holder's name stands whole beside a wide card's text at ${width}px`, async ({
    page,
  }) => {
    const drawer = await openCard(page, 'ru', width, {
      held: `claude agent a28448b71e9c4d203 (session ${IN_VSCODE})`,
      unblocked: true,
    })
    const holder = drawer.locator('.card-holder-value')
    const name = holder.locator('.open-action-name')
    await expect(name).toHaveText('claude agent a28448b71e9c4d203')
    expect(await name.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
    // The session's own start goes under the name, on its edge.
    const [words, id] = await Promise.all([box(name), box(holder.locator('.holder-id'))])
    expect(id.x).toBeCloseTo(words.x, 0)
    expect(id.y).toBeGreaterThanOrEqual(words.bottom)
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

test('a goal on a phone starts every part on one edge, and its date under the properties', async ({
  page,
}) => {
  const drawer = await openCard(page, 'ru', 390, {
    kind: 'goal',
    timing: { last_activity_at: '2026-04-04T10:17:00Z', state_since: '2026-02-05T10:17:00Z' },
    participants: [working(1), working(2)],
  })
  const date = drawer.locator('time[datetime="2026-04-04T10:17:00Z"]')
  await expect(date).toBeVisible()
  const { card, state, tabs, title } = await places(drawer)
  const when = await box(date)
  expect(title.x - card.x).toBe(12)
  expect(state.x).toBe(title.x)
  expect(when.x).toBeCloseTo(title.x, 0)
  // After what the goal is and what holds for it, and still in the head.
  expect(when.y).toBeGreaterThan(state.bottom)
  expect(when.y).toBeLessThan(tabs.y)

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
