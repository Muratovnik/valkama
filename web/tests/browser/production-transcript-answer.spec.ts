import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { shot } from './boardPage.ts'
import { openFirstConversation } from './conversationReading.ts'
import { settledBox } from './editorPage.ts'
import { openCard } from './openSessionPage.ts'
import { workItemRef } from './planningFixtures.ts'
import { transcriptFixture } from './sessionTranscriptFixture.ts'
import { test } from './test.ts'

/**
 * The answer leads the conversation and the calls are its log: the answer that ended a turn
 * stands whole, its table uses the width it has, and calls made together are one line of the log.
 */

const IDENTIFIER = 'an_identifier_that_must_stay_in_one_piece_when_copied'
const table = [
  '| What was done with the finding | Findings |',
  '| --- | --- |',
  '| Collected into groups that wait for the owner to answer | 67 |',
  '| Moved under the goals that had been accepted before that day | 3 |',
  '| Put off until the maintainers publish their next version | 1 |',
].join('\n')
const wide = [
  '| Where | What it is | Why it stays |',
  '| --- | --- | --- |',
  `| ${IDENTIFIER} | A name the reader compares letter by letter | The report quotes it whole |`,
].join('\n')
const lines = (name: string) =>
  Array.from({ length: 30 }, (_, index) => `${name}, paragraph ${index + 1}.`).join('\n\n')
const pairOf = (letter: string) => letter.repeat(24)
const call = (letter: string) => ({
  id: `call-${letter}`,
  kind: 'tool',
  name: `Tool ${letter}`,
  pair_id: pairOf(letter),
  detail_token: `call-${letter}`,
})
const result = (letter: string, status: 'ok' | 'error' = 'ok') => ({
  id: `result-${letter}`,
  kind: 'result',
  pair_id: pairOf(letter),
  status,
  detail_token: `result-${letter}`,
})
const note = { id: 'note', kind: 'assistant', text: lines('Note on the way') }
const answer = {
  id: 'answer',
  kind: 'assistant',
  final: true,
  text: `Every finding is sorted.\n\n${table}\n\n${wide}\n\n${lines('Answer')}\n\nThe last line.`,
}

/** `tails` are the pages the polls of a live conversation bring, one after another. */
async function open(page: Page, width: number, entries: object[], tails: object[][] = []) {
  await openCard(page, { locale: 'en', width: Math.max(width, 1280) })
  await page.setViewportSize({ width, height: 900 })
  await transcriptFixture(page)
  const live = tails.length > 0
  await page.route('**/api/session-transcript?**', async (route) => {
    const query = new URL(route.request().url()).searchParams
    if (query.has('progress') || query.has('replies')) return route.fallback()
    if (query.has('detail'))
      return route.fulfill({ json: { text: `Text of ${query.get('detail')}`, truncated: false } })
    return route.fulfill({
      json: {
        state: 'ready',
        entries: query.has('after') ? (tails.shift() ?? []) : entries,
        before: null,
        after: 'tail',
        live,
        skipped: 0,
      },
    })
  })
  await page.clock.install()
  const panel = await openFirstConversation(page)
  const row = (id: string) => panel.locator(`[data-transcript-entry="${id}"]`)
  return { panel, row, feed: panel.getByRole('region', { name: 'Messages', exact: true }) }
}

const linesOf = (cell: Locator) =>
  cell.evaluate((node) => {
    const range = document.createRange()
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT)
    const tops = new Set<number>()
    for (let words = walker.nextNode(); words; words = walker.nextNode()) {
      range.selectNodeContents(words)
      for (const rect of range.getClientRects()) tops.add(Math.round(rect.top))
    }
    return tops.size
  })
const spill = (box: Locator) => box.evaluate((node) => node.scrollWidth - node.clientWidth)

test('a table that fits its column keeps each cell on one line', async ({ page }, info) => {
  const { panel } = await open(page, 1600, [answer])
  const cells = panel.getByRole('table').filter({ hasText: 'What was done' }).getByRole('cell')
  await expect(cells).toHaveCount(6)
  // A frame is a region only while it scrolls, as the phone's test below finds it.
  await expect(panel.getByRole('region', { name: /What was done/u })).toHaveCount(0)
  for (const cell of await cells.all()) expect(await linesOf(cell)).toBe(1)
  await page.screenshot(shot(info, 'answer-1600.png'))
})

test('a table wider than the text runs on past its end while the panel has room', async ({
  page,
}, info) => {
  const { panel, feed } = await open(page, 1600, [answer])
  // The board and the card beside it take half the window: closed, they leave it whole.
  await page.getByRole('button', { name: `Close ${workItemRef.reference}` }).click()
  await page.getByRole('button', { name: 'Close Work MAIN', exact: true }).click()
  const table = panel.getByRole('table').filter({ hasText: 'Why it stays' })
  const text = await settledBox(panel.getByText('Every finding is sorted.', { exact: true }))
  const drawn = await settledBox(table)
  // It starts where the text does, and all of it is in sight: no frame of it scrolls.
  expect(Math.abs(drawn.x - text.x)).toBeLessThanOrEqual(1)
  expect(drawn.width).toBeGreaterThan(text.width + 1)
  await expect(panel.getByRole('region', { name: /Why it stays/u })).toHaveCount(0)
  expect(await spill(feed)).toBeLessThanOrEqual(1)
  await page.screenshot(shot(info, 'answer-wide-1600.png'))
})

test('on a phone a table wider than its column scrolls in its own frame', async ({
  page,
}, info) => {
  const { panel, feed } = await open(page, 390, [answer])
  const frame = panel.getByRole('region', { name: /Why it stays/u })
  await frame.scrollIntoViewIfNeeded()
  expect(await spill(frame)).toBeGreaterThan(0)
  expect(await spill(feed)).toBeLessThanOrEqual(1)
  expect(await linesOf(frame.getByRole('cell', { name: IDENTIFIER }))).toBe(1)
  await page.screenshot(shot(info, 'answer-390.png'))
})

test('the answer that ended a turn stands whole at 15/24, and a long note on the way folds', async ({
  page,
}) => {
  const { row, panel } = await open(page, 1280, [
    note,
    answer,
    { id: 'next', kind: 'user', text: 'Thank you.' },
  ])
  await expect(row('note').getByRole('button', { name: 'Show all' })).toHaveCount(1)
  await expect(row('answer').getByRole('button', { name: 'Show all' })).toHaveCount(0)
  const end = panel.getByText('The last line.', { exact: true })
  await end.scrollIntoViewIfNeeded()
  await expect(end).toBeInViewport()
  await expect(end).toHaveCSS('font-size', '15px')
  await expect(end).toHaveCSS('line-height', '24px')
})

test('what arrives after an answer neither folds it nor moves the reader', async ({ page }) => {
  const { row, feed, panel } = await open(
    page,
    1280,
    [{ id: 'ask', kind: 'user', text: 'Sort the findings.' }, note, call('a')],
    [
      [result('a'), answer],
      [{ id: 'more', kind: 'user', text: 'And the rest?' }, call('b')],
      [result('b'), { ...note, id: 'later' }],
    ],
  )
  await expect(row('call-a')).toContainText('Waiting for result')
  await page.clock.fastForward(3100)
  await expect(panel.getByText('The last line.', { exact: true })).toBeInViewport()
  await expect(row('call-a')).not.toContainText('Waiting for result')
  const reading = panel.getByText('Answer, paragraph 9.', { exact: true })
  await reading.evaluate((element) => element.scrollIntoView({ block: 'center' }))
  await expect(panel.getByRole('button', { name: 'Go to latest' })).toBeVisible()
  const place = await settledBox(reading)
  const { height } = await settledBox(row('answer'))
  for (const arrived of ['more', 'later']) {
    await page.clock.fastForward(3100)
    await expect(row(arrived)).toBeAttached()
    const whole = await settledBox(row('answer'))
    const now = await settledBox(reading)
    expect(whole.height).toBe(height)
    expect(Math.abs(now.y - place.y)).toBeLessThan(1)
  }
  expect(await spill(feed)).toBeLessThanOrEqual(1)
})

test('calls made together fold into one line that counts them and the failed, a call going on stands apart', async ({
  page,
}, info) => {
  const { row, panel } = await open(
    page,
    1280,
    [note, call('a'), call('b'), call('c'), result('b', 'error'), result('a')],
    [[]],
  )
  const run = panel.locator('[data-transcript-group]')
  await expect(run).toHaveCount(1)
  const line = run.getByRole('button', { name: '2 other calls' })
  await expect(line).toContainText('1 failed')
  await expect(line).toHaveAttribute('aria-expanded', 'false')
  await expect(row('call-a')).toBeHidden()
  await expect(row('call-c')).toContainText('Waiting for result')
  await page.screenshot(shot(info, 'calls-1280.png'))
  await line.click()
  await expect(row('call-a')).toBeVisible()
  await expect(row('call-a').locator('[data-dimension="transcript-result"]')).toHaveCount(0)
  await expect(row('call-b')).toContainText('Failed')
  await row('call-b').getByRole('button').click()
  const parts = row('call-b').getByRole('region')
  await expect(parts).toHaveText(['Text of call-b', 'Text of result-b'])
})

const said = (id: string, kind: string) => ({ id, kind, text: `Text of ${id}.` })

test('a turn stands 32px from the next, what was said 24px from what was done, two lines of the log 8px apart', async ({
  page,
}) => {
  const { panel } = await open(
    page,
    1280,
    [
      said('ask', 'user'),
      said('first', 'assistant'),
      call('a'),
      call('b'),
      result('a'),
      result('b'),
      call('c'),
      said('last', 'user'),
    ],
    [[]],
  )
  // The two calls that ended are one line, and the one going on is another.
  const entries = panel.getByRole('list').first().locator(':scope > li')
  await expect(entries).toHaveCount(5)
  const gaps = () =>
    entries.evaluateAll((rows) =>
      rows
        .slice(1)
        .map(
          (row, index) =>
            row.getBoundingClientRect().top - rows[index].getBoundingClientRect().bottom,
        ),
    )
  await expect.poll(gaps).toEqual([32, 24, 8, 32])
})

const ask = { id: 'ask', kind: 'user', text: 'Sort the findings.' }
const brief = { id: 'brief', kind: 'assistant', final: true, text: 'Every finding is sorted.' }
/** Whether the feed stands at its end, and how far the row's top is from the feed's. */
const placeOf = async (feed: Locator, row: Locator) =>
  row.evaluate(
    (node, box) => {
      if (!(box instanceof HTMLElement)) throw new TypeError('No feed')
      return {
        atEnd: box.scrollHeight - box.clientHeight - box.scrollTop < 2,
        top: Math.round(node.getBoundingClientRect().top - box.getBoundingClientRect().top),
      }
    },
    await feed.elementHandle(),
  )

for (const width of [1440, 390]) {
  test(`at ${width}px a finished answer longer than the view opens at its first line, and a refresh returns to the place read`, async ({
    page,
  }, info) => {
    const { panel, row, feed } = await open(page, width, [ask, note, answer])
    const start = panel.getByText('Every finding is sorted.', { exact: true })
    const end = panel.getByText('The last line.', { exact: true })
    const latest = panel.getByRole('button', { name: 'Go to latest' })
    await expect(start).toBeInViewport({ ratio: 1 })
    await expect(end).not.toBeInViewport()
    const opened = await placeOf(feed, row('answer'))
    expect(opened.top).toBeGreaterThanOrEqual(0)
    expect(opened.top).toBeLessThan(24)
    await page.screenshot(shot(info, `opened-${width}.png`))
    await latest.click()
    await expect(end).toBeInViewport({ ratio: 1 })
    await expect(latest).toBeHidden()
    await page.reload()
    await expect(end).toBeInViewport({ ratio: 1 })
    await expect(latest).toBeHidden()
    const reading = panel.getByText('Answer, paragraph 9.', { exact: true })
    // The reader's own wheel ends the bringing back; a script's scroll does not.
    await feed.hover()
    await page.mouse.wheel(0, -200)
    await expect(latest).toBeVisible()
    await reading.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    const before = await settledBox(reading)
    await page.reload()
    await expect(reading).toBeInViewport({ ratio: 1 })
    await expect
      .poll(async () => {
        const now = await settledBox(reading)
        return Math.abs(now.y - before.y)
      })
      .toBeLessThan(2)
  })

  test(`at ${width}px an answer that fits opens at the end`, async ({ page }) => {
    const short = await open(page, width, [ask, note, brief])
    await expect(short.row('brief')).toBeInViewport({ ratio: 1 })
    expect(await placeOf(short.feed, short.row('brief'))).toMatchObject({ atEnd: true })
    await expect(short.panel.getByRole('button', { name: 'Go to latest' })).toBeHidden()
  })

  test(`at ${width}px a turn still going after a long answer opens at the end`, async ({
    page,
  }) => {
    const going = await open(page, width, [answer, { ...ask, id: 'next' }, call('a')], [[]])
    await expect(going.row('call-a')).toBeInViewport({ ratio: 1 })
    expect(await placeOf(going.feed, going.row('call-a'))).toMatchObject({ atEnd: true })
  })
}
