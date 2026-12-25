/**
 * The find of a conversation in a browser: Ctrl+F, or the glass in the head, opens its bar over the
 * messages; the match nearest above the reader comes first and Enter goes up from it, past what the
 * page holds as well; each match stands in the middle of the messages, marked and clear of the bar;
 * and Escape takes the marks away and gives the focus back.
 *
 * Served eight turns, each answered at length, of which a read brings two.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { answered, openPaged } from './pagedConversation.ts'
import { test } from './test.ts'

/** The marks of the current match: whose words they are in, and where. */
const currentMarks = (page: Page) =>
  page.evaluate(() =>
    [...(CSS.highlights.get('find-current') ?? [])].map((range) => {
      const { left, right, top, bottom } = (range as Range).getBoundingClientRect()
      const row =
        range.startContainer.parentElement?.closest<HTMLElement>('[data-transcript-entry]')
      return {
        entry: row?.dataset.transcriptEntry,
        text: (range as Range).toString(),
        box: { left, right, top, bottom },
      }
    }),
  )

/** The current match is this answer's, brought to the middle of the messages, clear of the bar. */
async function expectCurrent(page: Page, panel: Locator, turn: number, words: string) {
  const feed = panel.locator('[data-conversation-feed]')
  await expect
    .poll(async () => {
      const marks = await currentMarks(page)
      const room = await feed.boundingBox()
      const [{ box, entry } = { box: null, entry: '' }] = marks
      const middle = box && room && (box.top + box.bottom) / 2 - (room.y + room.height / 2)
      return { entry, marks: marks.length, offMiddle: middle === null || Math.abs(middle) > 1 }
    }, `the match in answer ${turn}`)
    .toEqual({ entry: answered(turn), marks: 1, offMiddle: false })
  const [mark] = await currentMarks(page)
  expect(mark.text).toBe(words)
  const bar = await panel.getByRole('search').boundingBox()
  expect(bar && (mark.box.top >= bar.y + bar.height || mark.box.right <= bar.x)).toBe(true)
}

for (const { count, field, latest, locale, open, width } of [
  {
    locale: 'en',
    width: 1534,
    field: 'Find',
    open: 'Find in the conversation',
    count: (at: number) => `${at} of 8`,
    latest: 'Not in the messages',
  },
  {
    locale: 'ru',
    width: 390,
    field: 'Найти',
    open: 'Поиск по беседе',
    count: (at: number) => `${at} из 8`,
    latest: 'В сообщениях нет',
  },
] as const) {
  test(`the find goes up from the reader through the whole conversation, ${locale} at ${width}px`, async ({
    page,
  }) => {
    const { entry, panel, read } = await openPaged(page, { height: 860, locale, width })
    const bar = panel.getByRole('search', { name: open })
    await panel.locator('[data-conversation-feed]').focus()
    await page.keyboard.press('Control+f')
    const input = bar.getByRole('textbox', { name: field })
    await expect(input).toBeFocused()
    await input.fill('line 30.')
    const status = bar.getByRole('status')
    await expect(status).toContainText(count(8))
    await expectCurrent(page, panel, 8, 'line 30.')

    await page.keyboard.press('Enter')
    await expect(status).toContainText(count(7))
    await expectCurrent(page, panel, 7, 'line 30.')
    expect(read.filter((cursor) => cursor.startsWith('at:'))).toEqual([])

    // The sixth answer is before what was read, and the conversation opens at it.
    await expect(entry(answered(6))).toHaveCount(0)
    await page.keyboard.press('Enter')
    await expect(status).toContainText(count(6))
    await expectCurrent(page, panel, 6, 'line 30.')
    expect(read.filter((cursor) => cursor.startsWith('at:'))).toEqual(['at:6'])

    await page.keyboard.press('Shift+Enter')
    await expect(status).toContainText(count(7))
    await expectCurrent(page, panel, 7, 'line 30.')

    await input.fill('line 99.')
    await expect(status).toContainText(latest)
    await expect.poll(() => currentMarks(page)).toEqual([])
    await page.keyboard.press('Escape')
    await expect(bar).toHaveCount(0)
    await expect(panel.locator('[data-conversation-feed]')).toBeFocused()
  })
}

test('the glass in the head opens the find, and a word on screen is marked where it stands', async ({
  page,
}) => {
  const { panel } = await openPaged(page, { width: 1280 })
  const feed = panel.locator('[data-conversation-feed]')
  const before = await feed.evaluate((node) => node.scrollTop)
  await panel.locator('[data-conversation-find]').click()
  await panel.getByRole('search').getByRole('textbox').fill('answer 8, line 3.')
  await expect(panel.getByRole('search').getByRole('status')).toContainText('1 of 1')
  const words = async () => {
    const marks = await currentMarks(page)
    return marks.map(({ text }) => text)
  }
  await expect.poll(words).toEqual(['Answer 8, line 3.'])
  // It was in sight already, so nothing moved.
  expect(await feed.evaluate((node) => node.scrollTop)).toBe(before)
})
