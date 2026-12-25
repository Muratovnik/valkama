/**
 * The way through «Needs my answer» in the section's head: «Question N of M», M counting the
 * questions still waiting and N the one on show, and the steps to the one before and after,
 * which put it on show in its place. A question answered here stays in the list, saying so, and
 * goes under «Answered in the last day» only at a read that moves nothing from under the reader.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import type { InputRequestEntry, InputRequestField } from '@/shared/api/inputRequestModel.ts'

import { box } from './editorPage.ts'
import { firstOnShow, inboxTab, openRequests, rowOf, showQuestion, toList } from './inboxPage.ts'
import { asked, routeField, send } from './questionBackend.ts'
import { openQuestion } from './questionPage.ts'
import { test } from './test.ts'

const POLL = 30_000
const WORDS = {
  en: { group: 'Question navigation', place: 'Question', of: 'of' },
  ru: { group: 'Навигация по вопросам', place: 'Вопрос', of: 'из' },
} as const
type Locale = keyof typeof WORDS
const field = (id: string, label: string): InputRequestField => ({ ...routeField, id, label })
const id = (index: number) => `66666666-6666-4666-8666-${String(index + 1).padStart(12, '0')}`
/** Blocks named «Block 1» and on, the first on top: the list puts the newest first. */
const blocks = (count: number, fields = 2): InputRequestEntry[] =>
  Array.from({ length: count }, (_, index) =>
    asked({
      request_id: id(index),
      title: `Block ${index + 1}`,
      created_at: new Date(Date.UTC(2026, 9, 24, 10, 0) - index * 60_000).toISOString(),
      fields: Array.from({ length: fields }, (_, at) =>
        field(`f${at}`, `Field ${index + 1}.${at}`),
      ),
    }),
  )

/** What the count draws: a phone's line holds its numbers alone, and its name says the rest. */
const placed = (words: (typeof WORDS)[Locale], width: number, at: number, of: number) =>
  width > 390 ? `${words.place} ${at} ${words.of} ${of}` : `${at} ${words.of} ${of}`

async function openList(page: Page, entries: InputRequestEntry[], width = 1280, locale?: Locale) {
  await page.setViewportSize({ width, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  if (locale)
    await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
  await page.clock.install()
  const opened = await openQuestion(page, entries)
  await page.keyboard.press('Escape')
  await expect(opened.drawer).toHaveCount(0)
  const section = await firstOnShow(await openRequests(page))
  const words = WORDS[locale ?? 'en']
  const group = section.getByRole('group', { name: words.group })
  await expect(group.getByRole('button')).toHaveCount(3)
  const [count, up, down] = await group.getByRole('button').all()
  if (!count || !up || !down) throw new Error('no way through the list')
  // What it says, apart from the room it keeps for its widest number, which no one reads.
  const place = count.locator('.request-navigator-now')
  await page.evaluate(() => document.fonts.ready)
  return {
    ...opened,
    section,
    group,
    count,
    place,
    up,
    down,
    words,
    scroller: section.locator('.request-reader'),
  }
}

/** Two frames, for the count to read where the list stands after a change. */
const settle = (page: Page) =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  )
const block = (section: Locator, title: string) =>
  section
    .locator('.request-card')
    .filter({ has: section.page().getByRole('heading', { name: title, exact: true }) })

/** How many lines the words of an element stand on, read off their text's own boxes. */
const lines = (locator: Locator) =>
  locator.evaluate((element) => {
    const range = document.createRange()
    range.selectNodeContents(element)
    return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size
  })

/** Whether this block is on show and read from its beginning. */
async function onTop(section: Locator, scroller: Locator, title: string) {
  await expect(block(section, title)).toBeVisible()
  return scroller.evaluate((node) => node.scrollTop === 0)
}

/** The vertical middles of these, which stand on one line when they agree. */
const middles = (controls: Locator[]) =>
  Promise.all(
    controls.map(async (control) => {
      const at = await box(control)
      return at.y + at.height / 2
    }),
  )
const spread = (values: number[]) => Math.max(...values) - Math.min(...values)

/**
 * The points 21px from the middle of this control, across and down, that miss it: a 44px target
 * less the half pixel hit testing rounds, where two targets meet edge to edge.
 */
const missesAcross44 = (control: Locator) =>
  control.evaluate((element) => {
    const at = element.getBoundingClientRect()
    const x = at.left + at.width / 2
    const y = at.top + at.height / 2
    const points = [
      [x - 21, y],
      [x + 21, y],
      [x, y - 21],
      [x, y + 21],
    ] as const
    return points
      .filter(([px, py]) => !element.contains(document.elementFromPoint(px, py)))
      .map(([px, py]) => `${px - x},${py - y} on ${document.elementFromPoint(px, py)?.className}`)
  })

for (const locale of ['en', 'ru'] as const) {
  test(`the count stands on the tab, with no navigation for a single question, ${locale}`, async ({
    page,
  }) => {
    const { section, group, place, requests, words } = await openList(
      page,
      blocks(2, 1),
      390,
      locale,
    )
    const status = section.locator('.request-toolbar .request-status[role="status"]')
    const line = section.locator('.request-toolbar')
    const below = async () => {
      const bar = await box(section.locator('.inbox-bar'))
      const question = await box(section.locator('[data-request-waiting]').first())
      return question.y - bar.y - bar.height
    }
    await expect(place).toHaveText(placed(words, 390, 1, 2))
    await toList(section).click()
    // The list and the question stand in turn, and the way through is the question's.
    await expect(group).toHaveCount(0)
    await expect(inboxTab(section, 'answer')).toHaveText(/ 2$/u)
    await expect(line).toHaveCSS('clip-path', 'inset(50%)')
    const gap = await below()
    // Nothing stands between the tabs and the first question but the inset of the list's ground.
    expect(gap).toBeLessThanOrEqual(20)
    requests.settle(id(1), { status: 'answered', answers: { f0: 'move' }, answered_by: 'user' })
    await page.clock.runFor(POLL)
    await expect(status).toHaveText(locale === 'ru' ? 'Ждут ответа: 1' : 'Waiting for an answer: 1')
    await expect(line).toHaveCSS('clip-path', 'inset(50%)')
    await expect(inboxTab(section, 'answer')).toHaveText(/ 1$/u)
    expect(await below()).toBe(gap)
    await showQuestion(section, 'Block 1')
    await expect(group).toHaveCount(0)
  })

  for (const width of [1280, 390] as const) {
    test(`the count and both steps stand on one line, and the steps keep their place as a number grows, ${locale} at ${width}`, async ({
      page,
    }) => {
      const { group, count, place, up, down, words, requests } = await openList(
        page,
        blocks(10, 1),
        width,
        locale,
      )
      await page.mouse.move(0, 0)
      await expect(place).toHaveText(placed(words, width, 1, 10))
      // Its name is the whole of it at every width, with no room kept for a wider number read out.
      await expect(count).toHaveAccessibleName(`${words.place} 1 ${words.of} 10`)
      // One line: the words on one, and the three on the axis of that line.
      expect(await lines(place)).toBe(1)
      expect(spread(await middles([count, up, down]))).toBeLessThan(1)
      // The count grows away from the steps, which stay under the pointer that walks them.
      const where = async () => {
        const [whole, first, second] = [await box(group), await box(up), await box(down)]
        return { up: first, down: second, end: whole.x + whole.width }
      }
      const before = await where()
      // N gains a digit.
      await down.press('End')
      await expect(place).toHaveText(placed(words, width, 10, 10))
      expect(await where()).toEqual(before)
      // M loses one, as a block answered in another window leaves the next read.
      requests.settle(id(3), { status: 'answered', answers: { f0: 'move' }, answered_by: 'user' })
      await page.clock.runFor(POLL)
      await expect(place).toHaveText(placed(words, width, 9, 9))
      expect(await where()).toEqual(before)
      expect(await lines(place)).toBe(1)
    })
  }

  test(`under a phone's width each of the three answers across 44px, ${locale}`, async ({
    page,
  }) => {
    const { section, count, place, up, down } = await openList(page, blocks(3, 1), 390, locale)
    await page.mouse.move(0, 0)
    for (const control of [count, up, down]) expect(await missesAcross44(control)).toEqual([])
    // One line over the question: the way back begins it, then the count and its steps, and what
    // is asked of the whole list ends it.
    const back = toList(section)
    const way = await box(back)
    const commands = await box(section.locator('.inbox-commands'))
    const last = await box(down)
    const first = await box(count)
    expect(spread(await middles([back, place, up, down]))).toBeLessThan(1)
    expect(first.x).toBeGreaterThanOrEqual(way.x + way.width)
    const apart = commands.x - last.x - last.width
    expect(apart).toBeGreaterThanOrEqual(0)
    expect(apart).toBeLessThanOrEqual(12)
  })
}

test('with room for both the count and the steps stand on the line of the tabs', async ({
  page,
}) => {
  const { section, count, up, down } = await openList(page, blocks(3, 1))
  expect(spread(await middles([section.getByRole('tablist'), count, up, down]))).toBeLessThan(1)
})

test('a long queue names its full length from the first count and keeps the first choice through End', async ({
  page,
}) => {
  // A final count alone misses a first announcement of just the rows above the fold.
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      const place = document.querySelector('.request-navigator-now')?.textContent
      if (place) {
        Object.defineProperty(window, '__firstQuestionCount', { value: place })
        observer.disconnect()
      }
    })
    observer.observe(document, { childList: true, subtree: true, characterData: true })
  })
  const { count, section, requests } = await openList(page, blocks(100, 1))
  await expect(count).toHaveAccessibleName('Question 1 of 100')
  const firstCount = await page.evaluate(
    () => (window as unknown as { __firstQuestionCount?: string }).__firstQuestionCount,
  )
  expect(firstCount).toBe('Question 1 of 100')
  const firstChoice = block(section, 'Block 1').getByRole('radio', {
    name: 'Keep the comments',
    exact: true,
  })
  await firstChoice.check()
  await count.press('End')
  await expect(count).toHaveAccessibleName('Question 100 of 100')
  await count.press('Enter')
  await expect(block(section, 'Block 100').getByRole('radio').first()).toBeFocused()
  await count.press('Home')
  await expect(count).toHaveAccessibleName('Question 1 of 100')
  await expect(firstChoice).toBeChecked()
  expect(requests.writes).toHaveLength(0)
})

test('the steps put the next and the previous question on show from its top, and say which it is', async ({
  page,
}) => {
  const { section, count, place, up, down, scroller } = await openList(page, blocks(5))
  await expect(place).toHaveText('Question 1 of 5')
  await down.click()
  await settle(page)
  await expect(place).toHaveText('Question 2 of 5')
  expect(await onTop(section, scroller, 'Block 2')).toBe(true)
  // Read to its end, it leaves the next one to be read from its own beginning.
  await scroller.evaluate((node) => (node.scrollTop = node.scrollHeight))
  // Pressed again where it stands, it goes on: nothing rose under it.
  await down.click()
  await settle(page)
  await expect(place).toHaveText('Question 3 of 5')
  expect(await onTop(section, scroller, 'Block 3')).toBe(true)
  await up.click()
  await settle(page)
  await expect(place).toHaveText('Question 2 of 5')
  expect(await onTop(section, scroller, 'Block 2')).toBe(true)
  await expect(up).toBeFocused()
  // The keys walk from any of the three, and focus stays where it is.
  await page.keyboard.press('ArrowDown')
  await settle(page)
  await expect(place).toHaveText('Question 3 of 5')
  expect(await onTop(section, scroller, 'Block 3')).toBe(true)
  await page.keyboard.press('Home')
  await settle(page)
  await expect(place).toHaveText('Question 1 of 5')
  expect(await onTop(section, scroller, 'Block 1')).toBe(true)
  await page.keyboard.press('End')
  await settle(page)
  await expect(place).toHaveText('Question 5 of 5')
  await expect(block(section, 'Block 5').locator('.request-header')).toBeInViewport()
  await page.keyboard.press('ArrowUp')
  await settle(page)
  await expect(place).toHaveText('Question 4 of 5')
  await expect(up).toBeFocused()
  // The count goes to where the question on show is answered.
  await count.press('Enter')
  await expect(block(section, 'Block 4').getByRole('radio').first()).toBeFocused()
})

test('the count follows the row chosen in the list', async ({ page }) => {
  const { section, place } = await openList(page, blocks(4))
  for (const title of ['Block 2', 'Block 4', 'Block 1']) {
    await showQuestion(section, title)
    await expect(rowOf(section, title)).toHaveAttribute('aria-current', 'true')
    await expect(section.locator('.request-row[aria-current]')).toHaveCount(1)
    await expect(place).toHaveText(`Question ${title.at(-1)} of 4`)
  }
})

test('an answered question keeps its place in the list and goes under «Answered» at a read that moves nothing', async ({
  page,
}) => {
  const { section, place } = await openList(page, blocks(3, 1))
  const second = await showQuestion(section, 'Block 2')
  const [above, own] = [rowOf(section, 'Block 1'), rowOf(section, 'Block 2')]
  const status = section.locator('.request-toolbar .request-status')
  await expect(place).toHaveText('Question 2 of 3')
  await second.getByRole('radio').first().check()
  const before = [await box(above), await box(own)]
  await send(second).click()
  // The next one waiting is on show with the keyboard on it, and the list has not moved.
  await expect(block(section, 'Block 3')).toBeFocused()
  await expect(own).toContainText('Answer received')
  expect([await box(above), await box(own)]).toEqual(before)
  await expect(place).toHaveText('Question 2 of 2')
  await expect(status).toHaveText('Waiting for an answer: 2')

  // The next read, with the pointer on the row under it, which its going would move: it stays.
  await rowOf(section, 'Block 3').hover()
  await page.clock.runFor(POLL)
  await expect(own).toHaveCount(1)
  const fold = section.getByRole('button', { name: /^Answered in the last day/u })
  await expect(fold).toHaveText('Answered in the last day')

  // Asked for from above the rows: it goes, and nothing above it moves.
  await section.getByRole('button', { name: 'Refresh', exact: true }).click()
  // Until the day is read, what was answered here is the least there is.
  await expect(fold).toHaveText('Answered in the last day (1+)')
  await expect(own).toHaveCount(0)
  expect(await box(above)).toEqual(before[0])
  await expect(place).toHaveText('Question 2 of 2')
  // It opens in place: the press stays where it was and the row stands under it, and the
  // answer is there to be read and corrected.
  const press = await box(fold)
  await fold.click()
  await expect(own).toBeVisible()
  await expect(fold).toHaveText('Answered in the last day (1)')
  const { x, y, height } = press
  expect(await box(fold)).toMatchObject({ x, y, height })
  const below = await box(own)
  expect(below.y).toBeGreaterThan(press.y + press.height)
  const answer = await showQuestion(section, 'Block 2')
  await expect(answer.locator('.request-state')).toContainText('You answered')
  await expect(answer.getByRole('button', { name: 'Change answer', exact: true })).toBeVisible()
  await expect(place).toHaveText('Waiting for an answer: 2')
})

test('a block answered elsewhere while it holds a choice here no longer counts, and stays', async ({
  page,
}) => {
  const { section, place, requests } = await openList(page, blocks(3, 1))
  const first = block(section, 'Block 1')
  await first.getByRole('radio').first().check()
  requests.settle(id(0), { status: 'answered', answers: { f0: 'move' }, answered_by: 'user' })
  await page.clock.runFor(POLL)
  await expect(first.locator('.request-state')).toContainText('Answered')
  await expect(place).toHaveText('Waiting for an answer: 2')
  await expect(section.locator('.request-toolbar .request-status')).toHaveText(
    'Waiting for an answer: 2',
  )
  // A read from above it does not put it aside: it holds what was chosen and never sent.
  await section.getByRole('button', { name: 'Refresh', exact: true }).click()
  await page.clock.runFor(POLL)
  await expect(first).toBeVisible()
  await expect(section.getByRole('button', { name: /^Answered/u })).toHaveText(
    'Answered in the last day',
  )
})

test('a read while the keyboard stands on a row under an answered one leaves it where it is', async ({
  page,
}) => {
  const { section } = await openList(page, blocks(3, 1))
  const second = await showQuestion(section, 'Block 2')
  await second.getByRole('radio').first().check()
  await send(second).press('Enter')
  await expect(block(section, 'Block 3')).toBeFocused()
  await rowOf(section, 'Block 3').focus()
  await page.mouse.move(0, 0)
  await page.clock.runFor(POLL)
  await page.clock.runFor(POLL)
  await expect(rowOf(section, 'Block 2')).toHaveCount(1)
  await expect(section.getByRole('button', { name: /^Answered/u })).toHaveText(
    'Answered in the last day',
  )
})
