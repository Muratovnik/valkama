/**
 * Under the cost and the tokens a day's hint says that day's price of an hour of agent time on a
 * line of its own under the rows, named as the summary tile's line is, the cost's as an estimate,
 * at 1280 and 390 pixels, in English and in Russian, and stands inside the window with no word of
 * it broken across two lines; under the agent time it says none. Drawn first as a row of the grid,
 * its long name wrapped a word a line and broke words mid-word in a hint narrowed beside its
 * column at 390 pixels. Its figure stands on one line with the two words before it, and the line
 * stands as far from the note under it as from the rows over it: wrapped at the hint's widest, it
 * broke «agent / time: $4.6K/h» or left «23,6 $/ч» alone on a line, 2.85px over the next note
 * and 7.84px under the rows, one block with the notes.
 *
 * A day of five tasks with long names keeps its hint `EDGE` inside the window at 390 pixels, its
 * hour price in sight: narrowed beside its column, that hint took ten lines a name and ran 70px
 * past the window's foot, its hour price wholly under it. So it does in a window 844 and 1000
 * pixels tall, with the plot in the middle of the window and scrolled up as far as it goes: over
 * its stack, taller than the room over and under it, it was kept to its side and ran 76px past
 * the window's foot, or stood a pixel over its top. A day of the longest list a day's hint shows,
 * five long names, work of no task and the rest, keeps its hint whole in a window 900 pixels tall
 * at 320 and 430 pixels, where it stood with the day's name up to 252px over the window's top.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { task } from '../fixtures/analytics.ts'
import type { TimedStretch } from '../fixtures/analytics.ts'
import { pageAt, record } from './analyticsPage.ts'
import { openDays, pastTheDelay, settledHint } from './dayHintPage.ts'
import { requestedShot } from './keptShots.ts'
import { test } from './test.ts'

/**
 * A week whose Monday worked five hours on two tasks for $118 and 7 million tokens anew, made up
 * so that its hour price comes out exact by hand: $23.6 and 1.4 million an hour.
 */
const PRICED: TimedStretch[] = [
  {
    at: new Date(2026, 10, 9, 10),
    group: { work_item: task(1, 'One') },
    spend: { seconds: 2 * 3600, cost: 50, tokens: 3_000_000 },
  },
  {
    at: new Date(2026, 10, 9, 13),
    group: { work_item: task(2, 'Two') },
    spend: { seconds: 3 * 3600, cost: 68, tokens: 4_000_000 },
  },
]

/** Monday's hour price as its hint says it, by language and measure. */
const HOUR_PRICE = {
  en: {
    cost: 'An estimate at API prices of an hour of agent time: $23.6/h',
    tokens: 'Tokens processed anew in an hour of agent time: 1.4M/h',
  },
  ru: {
    cost: 'Оценка по ценам API на час работы агентов: 23,6 $/ч',
    tokens: 'Токены, обработанные заново, на час работы агентов: 1,4 млн/ч',
  },
} as const

/** The words the hour price's figure stands with on one line, by language and measure. */
const HELD = {
  en: { cost: 'agent time: $23.6/h', tokens: 'agent time: 1.4M/h' },
  ru: { cost: 'работы агентов: 23,6 $/ч', tokens: 'работы агентов: 1,4 млн/ч' },
} as const

/**
 * Where Monday's stack stands as the pointer comes to it: the window's height, and the plot in the
 * middle of the window or scrolled up as far as the page goes, the stack as near the window's top
 * as it comes.
 */
interface Standing {
  height: number
  plot: 'middle' | 'top'
}

/** How the stack is scrolled into view for each place of the plot. */
const SCROLLED: Record<Standing['plot'], ScrollLogicalPosition> = { middle: 'center', top: 'start' }

/**
 * Opens the task section's days under `measure` at `width` and rests the pointer on Monday's
 * stack, its slot found by its key, until its hint stands still; the window's size. The answer is
 * `PRICED`, the window 1000px tall and the plot in its middle unless `answer` and `standing` say
 * otherwise.
 */
async function mondayHint(
  page: Page,
  width: number,
  measure: 'cost' | 'time' | 'tokens',
  {
    answer = PRICED,
    standing = { height: 1000, plot: 'middle' },
  }: { answer?: TimedStretch[]; standing?: Standing } = {},
) {
  const days = await openDays(page, width, answer, pageAt({ by: 'work_item', measure }))
  const monday = days.locator('[data-tooltip-area][data-key^="2026-11-09"]')
  await expect(monday, 'Monday, one slot').toHaveCount(1)
  await page.setViewportSize({ width, height: standing.height })
  await monday
    .locator('[data-hint-mark]')
    .evaluate(
      (mark, block) => mark.scrollIntoView({ block, inline: 'nearest' }),
      SCROLLED[standing.plot],
    )
  await page.mouse.move(0, 0)
  await monday.locator('[data-hint-mark]').hover()
  await settledHint(page)
  return page.viewportSize() ?? { width, height: 0 }
}

/** The shown hint's line keyed `per-hour`. */
const hourPriceLine = (page: Page) => page.locator('.tooltip-hint [data-note="per-hour"]')

/** Text with every space a plain one, as the figures' no-break spaces are read here. */
const plain = (text: string | null) => String(text).replaceAll(/\s/gu, ' ').trim()

/**
 * The words the shown hint's lines break inside, among those of the parts `selector` finds: each
 * word whose letters stand on more than one line. With how many words were read, so that an empty
 * list says something.
 */
const brokenWords = (page: Page, selector: string) =>
  page.evaluate((within) => {
    const cells = document.querySelectorAll(within)
    const broken: string[] = []
    let read = 0
    for (const cell of cells) {
      const texts = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT)
      for (let node = texts.nextNode(); node; node = texts.nextNode()) {
        const text = node.textContent ?? ''
        for (const word of text.matchAll(/\S+/gu)) {
          read += 1
          const range = document.createRange()
          range.setStart(node, word.index)
          range.setEnd(node, word.index + word[0].length)
          const tops = new Set([...range.getClientRects()].map((one) => Math.round(one.top)))
          if (tops.size > 1) broken.push(word[0])
        }
      }
    }
    return { read, broken }
  }, selector)

/** The hint's parts with words: its names, figures and notes. */
const HINT_WORDS = '.tooltip-hint :is(.tooltip-body-name, .tooltip-body-figure, .tooltip-body-note)'

/**
 * The shown hint's hour-price line among what stands over and under it, letters to letters: the room
 * from the last series row's words down to the line's, and from the line's down to the next
 * note's, null where there is none; how many series rows and notes the hint has; and each word of
 * the line with the top of the line it stands on.
 */
const hourPriceParts = (page: Page) =>
  page.evaluate(() => {
    const hint = document.querySelector('.tooltip-hint')
    // The boxes of its letters alone, not of the elements its words stand in.
    const textOf = (element: Element | null | undefined) => {
      if (!element) return null
      const drawn: DOMRect[] = []
      const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
      for (let node = texts.nextNode(); node; node = texts.nextNode()) {
        const range = document.createRange()
        range.selectNodeContents(node)
        drawn.push(...[...range.getClientRects()].filter((rect) => rect.width > 0))
      }
      return {
        top: Math.min(...drawn.map((rect) => rect.top)),
        bottom: Math.max(...drawn.map((rect) => rect.bottom)),
      }
    }
    const line = hint?.querySelector('[data-note="per-hour"]')
    const rows = [...(hint?.querySelectorAll('[data-row]') ?? [])]
    const notes = [...(hint?.querySelectorAll('.tooltip-body-note') ?? [])]
    const own = textOf(line)
    const over = textOf(rows.at(-1)?.querySelector('.tooltip-body-name'))
    const under = textOf(line ? notes[notes.indexOf(line) + 1] : null)
    const words: { top: number; word: string }[] = []
    const texts = document.createTreeWalker(
      line ?? document.createElement('i'),
      NodeFilter.SHOW_TEXT,
    )
    for (let node = texts.nextNode(); node; node = texts.nextNode())
      for (const word of (node.textContent ?? '').matchAll(/\S+/gu)) {
        const range = document.createRange()
        range.setStart(node, word.index)
        range.setEnd(node, word.index + word[0].length)
        words.push({ word: word[0], top: Math.round(range.getClientRects()[0]?.top ?? -1) })
      }
    return {
      rows: rows.length,
      notes: notes.length,
      before: own && over ? own.top - over.bottom : null,
      after: own && under ? under.top - own.bottom : null,
      words,
    }
  })

/**
 * The last words of the shown hint's hour-price line, as many as `held` has, and how many lines
 * they stand on.
 */
async function heldWords(page: Page, held: string) {
  const { words } = await hourPriceParts(page)
  const last = words.slice(-held.split(' ').length)
  return {
    text: last.map((one) => one.word).join(' '),
    lines: new Set(last.map((one) => one.top)).size,
  }
}

for (const lang of ['en', 'ru'] as const)
  test.describe(`a day's hour price, ${lang}`, () => {
    test.use({ locale: lang === 'ru' ? 'ru-RU' : 'en-US' })
    for (const width of [1280, 390])
      for (const measure of ['cost', 'tokens'] as const)
        test(`a day's hint says its ${measure} of an hour of agent time at ${width}px, inside the window, its words whole`, async ({
          page,
        }, info) => {
          const window = await mondayHint(page, width, measure)
          const line = hourPriceLine(page)
          await expect(line, 'one line of the hour price').toHaveCount(1)
          const said = HOUR_PRICE[lang][measure]
          expect(plain(await line.textContent())).toBe(said)
          const hint = await page.locator('.tooltip-hint').boundingBox()
          const words = await brokenWords(page, '.tooltip-hint [data-note="per-hour"]')
          // The whole hint's, kept for a reader of the run: the day's own name is the grid's.
          const all = await brokenWords(page, HINT_WORDS)
          const held = await heldWords(page, HELD[lang][measure])
          await requestedShot(page, `hour-price-${lang}-${measure}-${width}`)
          await record(info, `hour-price-${lang}-${measure}-${width}`, {
            hint,
            window,
            words,
            all,
            held,
          })
          expect(hint, 'the hint drawn').not.toBeNull()
          expect(hint?.x ?? -1, 'inside the window on the left').toBeGreaterThanOrEqual(0)
          expect(hint?.y ?? -1, 'inside the window at the top').toBeGreaterThanOrEqual(0)
          expect((hint?.x ?? 0) + (hint?.width ?? 0)).toBeLessThanOrEqual(window.width)
          expect((hint?.y ?? 0) + (hint?.height ?? 0)).toBeLessThanOrEqual(window.height)
          expect(words.read, 'every word of the line read').toBe(said.split(' ').length)
          expect(words.broken, 'no word of the line broken across two lines').toEqual([])
          expect(held.text, 'the figure and the two words before it').toBe(HELD[lang][measure])
          expect(held.lines, 'the figure on one line with the two words before it').toBe(1)
        })
  })

/** A third task spent a million tokens with no known price. */
const UNPRICED_TOO: TimedStretch[] = [
  ...PRICED,
  {
    at: new Date(2026, 10, 9, 15),
    group: { work_item: task(3, 'Three') },
    spend: { seconds: 0, cost: null, tokens: 1_000_000, unpriced: 1_000_000 },
  },
]

for (const lang of ['en', 'ru'] as const)
  test.describe(`a day's hour price between the rows and a note, ${lang}`, () => {
    test.use({ locale: lang === 'ru' ? 'ru-RU' : 'en-US' })

    test('a partial sum names the unpriced work without implying a full hourly rate', async ({
      page,
    }) => {
      await mondayHint(page, 1280, 'cost', { answer: UNPRICED_TOO })
      await expect(hourPriceLine(page)).toHaveCount(0)
      const notes = page.locator('.tooltip-hint .tooltip-body-note')
      await expect(notes).toHaveCount(2)
      await expect(notes.first()).toContainText(
        lang === 'ru' ? 'В оценку не входят' : 'Excluded from the estimate',
      )
      await expect(notes.first()).toContainText(
        lang === 'ru' ? 'токенов без цены' : 'tokens without a price',
      )
      await expect(notes.last()).toContainText('MAIN-3 Three')
    })

    test('the hour price stands as far from the note under it as from the rows over it, its figure with the words before it, at 1280px', async ({
      page,
    }, info) => {
      // A third task reports a cost but no token count. The other two rows
      // retain their token rate and the missing count has a note below it.
      await mondayHint(page, 1280, 'tokens', {
        answer: [
          ...PRICED,
          {
            at: new Date(2026, 10, 9, 15),
            group: { work_item: task(3, 'Three') },
            spend: { seconds: 0, cost: 1, tokens: null },
          },
        ],
      })
      const parts = await hourPriceParts(page)
      const held = await heldWords(page, HELD[lang].tokens)
      await requestedShot(page, `hour-price-apart-${lang}`)
      await record(info, `hour-price-apart-${lang}`, { parts, held })
      expect(parts.rows, 'one row per task with known tokens').toBe(2)
      expect(parts.notes, 'the hourly rate and the missing count').toBe(2)
      expect(parts.before, 'the line under the rows').not.toBeNull()
      expect(parts.after, 'a note under the line').not.toBeNull()
      // Text to text; the layout places lines in sixty-fourths of a pixel.
      expect(parts.after ?? 0, 'as far from the note under it').toBeGreaterThanOrEqual(
        (parts.before ?? 0) - 0.05,
      )
      expect(held.text, 'the figure and the two words before it').toBe(HELD[lang].tokens)
      expect(held.lines, 'the figure on one line with the two words before it').toBe(1)
    })
  })

/**
 * A Monday of five tasks with long names, ten minutes each. Narrowed beside its column on a phone,
 * its hint took ten lines a name and ran past the window's foot.
 */
const CROWDED: TimedStretch[] = [1, 2, 3, 4, 5].map((number) => ({
  at: new Date(2026, 10, 9, 10),
  group: {
    work_item: task(
      number,
      `Rework the import of very long planning documents into the board, part ${number}`,
    ),
  },
  spend: { seconds: 600, cost: 1597.45, tokens: 99_150_000 },
}))

/**
 * A hint keeps this far from the window's edge (`DESIGN.md`); the library sets its place in whole
 * pixels, so its bottom may stand half a pixel nearer.
 */
const EDGE = 8
const ROUNDING = 0.5

type Drawn = Awaited<ReturnType<Locator['boundingBox']>>

/** Every box `EDGE` inside the window, its bottom and right within `ROUNDING` of it. */
function expectInside(
  boxes: readonly (readonly [string, Drawn])[],
  window: { height: number; width: number },
) {
  for (const [name, box] of boxes) {
    expect(box, `${name} drawn`).not.toBeNull()
    const { x = 0, y = 0, width = 0, height = 0 } = box ?? {}
    expect(x, `${name}: left`).toBeGreaterThanOrEqual(EDGE)
    expect(y, `${name}: top`).toBeGreaterThanOrEqual(EDGE)
    expect(x + width, `${name}: right`).toBeLessThanOrEqual(window.width - EDGE + ROUNDING)
    expect(y + height, `${name}: bottom`).toBeLessThanOrEqual(window.height - EDGE + ROUNDING)
  }
}

for (const lang of ['en', 'ru'] as const)
  test.describe(`a day of long names on a phone, ${lang}`, () => {
    test.use({ locale: lang === 'ru' ? 'ru-RU' : 'en-US' })
    for (const height of [844, 1000])
      for (const plot of ['middle', 'top'] as const)
        for (const measure of ['cost', 'tokens'] as const)
          test(`its hint under the ${measure} stands ${EDGE}px inside a window 390x${height}px, the plot at its ${plot}, its hour price in sight`, async ({
            page,
          }, info) => {
            const window = await mondayHint(page, 390, measure, {
              answer: CROWDED,
              standing: { height, plot },
            })
            const line = hourPriceLine(page)
            await expect(
              page.locator('.tooltip-hint [data-row]'),
              'a row for each task',
            ).toHaveCount(5)
            await expect(line, 'one line of the hour price').toHaveCount(1)
            await expect(line).toBeVisible()
            const hint = await page.locator('.tooltip-hint').boundingBox()
            const said = await line.boundingBox()
            const name = `crowded-${lang}-${measure}-${height}-${plot}`
            await requestedShot(page, name)
            await record(info, name, { hint, said, window })
            expectInside(
              [
                ['the hint', hint],
                ['its hour price', said],
              ],
              window,
            )
          })
  })

/**
 * A Monday of the longest list a day's hint shows: five tasks with names of up to 185 letters, two
 * more folded into the rest, and work of no task. Over its stack at 320px its hint is some 760px
 * tall, taller than the room over and under the stack in a window 900px tall.
 */
const LONGEST: TimedStretch[] = [
  ...[
    'Move the archive of old quarterly reports into the new storage, with a check of every file that moved, a note for each one left behind and the rules that decide which of them stay there',
    'Teach the import to read the long spreadsheets the finance team keeps, with their merged cells, their hidden columns and the totals they write by hand under every block of rows',
    'Write down how the nightly copy of the store is made, checked and brought back, with the steps a person takes when one of them fails at night',
    'Bring the spring round of the interface into the main line',
    'Find out why the search answers slowly on a large space, measure each step it takes, and keep the ones that help, with a test that holds them',
    'A short one',
    'Another short one',
  ].map((title, at) => ({
    at: new Date(2026, 10, 9, 9 + at),
    group: { work_item: task(10 + at, title) },
    spend: { seconds: 1800 - at * 100, cost: 40 - at * 3, tokens: 9_000_000 - at * 500_000 },
  })),
  {
    at: new Date(2026, 10, 9, 18),
    group: {},
    spend: { seconds: 900, cost: 12, tokens: 2_000_000 },
  },
]

for (const lang of ['en', 'ru'] as const)
  test.describe(`a day of the longest list on a phone, ${lang}`, () => {
    test.use({ locale: lang === 'ru' ? 'ru-RU' : 'en-US' })
    for (const width of [320, 430])
      for (const plot of ['middle', 'top'] as const)
        test(`its hint stands whole ${EDGE}px inside a window ${width}x900px, the plot at its ${plot}`, async ({
          page,
        }, info) => {
          const window = await mondayHint(page, width, 'cost', {
            answer: LONGEST,
            standing: { height: 900, plot },
          })
          // Five named, the work of no task, and the two folded into the rest.
          await expect(page.locator('.tooltip-hint [data-row]'), 'its rows').toHaveCount(7)
          const hint = await page.locator('.tooltip-hint').boundingBox()
          const name = `longest-${lang}-${width}-${plot}`
          await requestedShot(page, name)
          await record(info, name, { hint, window })
          // The day's name is the hint's first line: the hint whole inside the window shows it.
          expectInside([['the hint', hint]], window)
        })
  })

// The way back, focused as the section opened, is scrolled out of sight by then.
test('a window that changes its height leaves the read day and its hint in place', async ({
  page,
}) => {
  await mondayHint(page, 320, 'cost', {
    answer: LONGEST,
    standing: { height: 900, plot: 'middle' },
  })
  const panel = page.locator('.analytics-panel')
  const place = await panel.evaluate((box) => box.scrollTop)
  expect(place, 'scrolled down to the plot').toBeGreaterThan(0)
  await page.setViewportSize({ width: 320, height: 860 })
  await pastTheDelay(page)
  expect(await panel.evaluate((box) => box.scrollTop)).toBe(place)
  await expect(page.locator('.tooltip-hint [data-row]'), 'its rows').toHaveCount(7)
})

// The same day under the agent time has no hour price: an hour of time per hour says nothing.
// The tests above are its control, where the same locator finds the line.
test('a day’s hint says no hour price under the agent time', async ({ page }) => {
  await mondayHint(page, 1280, 'time')
  await expect(
    page.locator('.tooltip-hint .tooltip-body-head'),
    'the day’s hint shown',
  ).toHaveCount(1)
  await expect(hourPriceLine(page)).toHaveCount(0)
})
