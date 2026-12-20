/**
 * The threads in the built app, driven with the keys: what the keyboard reaches and in
 * which order, where focus lands after a write, and how a thread holds up on a phone and
 * in a forced palette, none of which a component test can see.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { openCard } from './editorPage.ts'
import { expectDateHeld, overflowingAuthor } from './metaLine.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { asked, openQuestion, QUESTION_ID } from './questionPage.ts'
import { test } from './test.ts'
import { reply, root, talkedOn } from './threadFixtures.ts'

async function openTalkedOn(page: Page, width = 1280) {
  await page.setViewportSize({ width, height: 900 })
  const opened = await openCard(page)
  opened.backend.item.comments.push(...talkedOn())
  await page.reload()
  await expect(opened.drawer.locator('.thread-entry').first()).toBeVisible()
  return opened
}

const threadOf = (drawer: Locator, text: string) =>
  drawer.locator('.thread-entry').filter({ hasText: text })
const focused = (page: Page) => page.locator(':focus')
/** The icon on the head of the root; each reply under it carries one of its own. */
const replyOn = (thread: Locator) =>
  thread.getByRole('button', { name: 'Reply', exact: true }).first()

for (const width of [1280, 390]) {
  test(`a reply goes from the keyboard at ${width}`, async ({ page }) => {
    const { backend, drawer } = await openTalkedOn(page, width)
    const thread = threadOf(drawer, 'Should the second report')
    await thread.focus()
    await page.keyboard.press('Tab')
    await expect(focused(page)).toHaveAccessibleName('Copy session ID')
    await expect(focused(page)).toHaveAttribute('aria-description', '019a2b3c-4d5e')
    await page.keyboard.press('Tab')
    await expect(focused(page)).toHaveAccessibleName('Reply')
    await expect(drawer.getByRole('button', { name: /^(Resolve|Reopen)$/u })).toHaveCount(0)
    await expect(drawer.getByLabel('Threads to show', { exact: true })).toHaveCount(0)
    await page.keyboard.press('Enter')
    const field = thread.getByRole('textbox', { name: 'Your reply' })
    await expect(field).toBeFocused()
    await expect(field).toBeInViewport()
    await expect(thread.locator('.reply-composer').getByRole('checkbox')).toHaveCount(0)

    // Empty: Escape closes it, leaves the card, and comes back to the way in.
    await page.keyboard.press('Escape')
    await expect(field).toBeHidden()
    await expect(drawer).toBeVisible()
    await expect(focused(page)).toHaveAccessibleName('Reply')

    await page.keyboard.press('Enter')
    await expect(field).toBeFocused()
    await page.keyboard.type('Beside it, then.')
    // With words in it: Escape asks about them where they are, and closes nothing, neither
    // the field nor the card, whose own question about leaving it stays down.
    await page.keyboard.press('Escape')
    await expect(field).toHaveValue('Beside it, then.')
    await expect(thread.locator('.confirm-strip')).toBeVisible()
    await expect(focused(page)).toHaveText('Keep writing')
    await expect(drawer.getByRole('button', { name: 'Keep editing', exact: true })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(thread.locator('.confirm-strip')).toHaveCount(0)
    await expect(field).toBeFocused()
    await expect(drawer).toBeVisible()

    await page.keyboard.press('Control+Enter')
    const written = thread.locator('.reply').filter({ hasText: 'Beside it, then.' })
    await expect(written).toBeFocused()
    await expect(field).toBeHidden()
    expect(backend.writes.at(-1)).toEqual({
      author: 'user',
      id: backend.item.work_item_id,
      body: 'Beside it, then.',
      intent_id: expect.any(String),
      reply_to: 3,
    })
    await expect(written.locator('.reply-meta')).toContainText('you')
    await expect(thread).not.toContainText('New reply')
    // The ring stands clear of the words and inside the replies' line, not on either.
    const ring = await written.evaluate((node) => {
      const style = getComputedStyle(node)
      const gap = Number.parseFloat(style.outlineOffset)
      const reach = gap + Number.parseFloat(style.outlineWidth)
      const line = node.parentElement?.getBoundingClientRect().left ?? 0
      const root = getComputedStyle(document.documentElement)
      return {
        corner: Number.parseFloat(style.borderTopLeftRadius) + gap,
        control: Number.parseFloat(root.getPropertyValue('--radius-control')),
        gap,
        left: node.getBoundingClientRect().left - reach - line,
      }
    })
    expect(ring.gap).toBeGreaterThanOrEqual(4)
    expect(ring.left).toBeGreaterThanOrEqual(1)
    // It turns at a control's corner, as every line focus is taken to does.
    expect(ring.corner).toBeLessThanOrEqual(ring.control)
  })
}

test('Reply leads to more replies when there is no receipt', async ({ page }) => {
  const { drawer } = await openTalkedOn(page)
  const thread = threadOf(drawer, 'Four replies below')
  await replyOn(thread).focus()
  await page.keyboard.press('Tab')
  await expect(thread.getByRole('button', { name: 'Notification delivery' })).toHaveCount(0)
  await expect(focused(page)).toHaveText('Show 2 more replies')
  await expect(focused(page)).toHaveAttribute('aria-expanded', 'false')
  await expect(thread.locator('.reply')).toHaveCount(2)
  await page.keyboard.press('Enter')
  await expect(thread.locator('.reply')).toHaveCount(4)
  await expect(thread.locator('.reply').first()).toBeFocused()
  await expect(thread.locator('.reply').first()).toContainText('First reply')
})

test('what opens more of a thread is bare, and starts where its text does', async ({ page }) => {
  const { backend, drawer } = await openTalkedOn(page)
  const long = Array.from({ length: 14 }, (_, at) => `Line ${at + 1} of a long root.`).join('\n\n')
  backend.item.comments.push(
    root(40, long),
    ...[41, 42, 43, 44].map((id) => reply(id, 40, `Reply ${id}.`)),
  )
  await page.reload()
  const thread = threadOf(drawer, 'Line 1 of a long root.')
  await expect(thread.locator('.reply')).toHaveCount(2)
  // Measured across several reads, so not while the drawer is still sliding in.
  await expect(drawer).toHaveCSS('transform', 'none')
  const look = (name: string) =>
    thread.getByRole('button', { name, exact: true }).evaluate((button) => {
      const range = document.createRange()
      range.selectNodeContents(button)
      const words = [...range.getClientRects()].find((rect) => rect.width > 0)
      return { ground: getComputedStyle(button).backgroundColor, words: words?.left ?? 0 }
    })
  const startOf = (selector: string) =>
    thread
      .locator(selector)
      .first()
      .evaluate((node) => node.getBoundingClientRect().left)
  const bare = 'rgba(0, 0, 0, 0)'
  // Raising the rest of a text or of a thread is a reading step, in words since they say how
  // much is left; what acts on the entry is `production-thread-actions.spec.ts`.
  const more = await look('Show all')
  const earlier = await look('Show 2 more replies')
  expect(more.ground).toBe(bare)
  expect(earlier.ground).toBe(bare)
  expect(Math.abs(more.words - (await startOf('.thread-text')))).toBeLessThanOrEqual(1)
  expect(Math.abs(earlier.words - (await startOf('.thread-text')))).toBeLessThanOrEqual(1)
})

for (const width of [1500, 390]) {
  test(`a long name with a session wraps by its words and the date takes a line under it at ${width}`, async ({
    page,
  }) => {
    const { backend, drawer } = await openTalkedOn(page, width)
    const long = overflowingAuthor(width)
    backend.item.comments.push(
      root(40, 'Who wrote this?', { author: `${long} (session 019a2b3c-4d5e)` }),
      reply(41, 40, 'And this?', { author: `${long}-again (session 019a2b3c-4d5e)` }),
    )
    await page.reload()
    const thread = threadOf(drawer, 'Who wrote this?')
    await expect(thread.locator('.reply')).toHaveCount(1)
    await expect(drawer).toHaveCSS('transform', 'none')
    // No head has the room for the whole name and its start beside the date.
    expect(await expectDateHeld(thread.locator('.thread-meta'), 'the root')).toBe('own line')
    expect(await expectDateHeld(thread.locator('.reply-meta'), 'the reply')).toBe('own line')
  })
}

test('a reply set aside for another thread comes back with its words', async ({ page }) => {
  const { drawer } = await openTalkedOn(page)
  const one = threadOf(drawer, 'Should the second report')
  const other = threadOf(drawer, 'Four replies below')
  await replyOn(one).click()
  await page.keyboard.type('Words to keep')
  await replyOn(other).click()
  await expect(other.getByRole('textbox', { name: 'Your reply' })).toBeVisible()
  await expect(one.locator('.thread-flag', { hasText: 'Draft' })).toBeVisible()
  await replyOn(one).press('Enter')
  await expect(one.getByRole('textbox', { name: 'Your reply' })).toHaveValue('Words to keep')
  await expect(one.locator('.thread-flag', { hasText: 'Draft' })).toHaveCount(0)
})

test('Cancel asks before it drops a reply, with focus on the way back', async ({ page }) => {
  const { drawer } = await openTalkedOn(page)
  const thread = threadOf(drawer, 'Should the second report')
  await replyOn(thread).click()
  await page.keyboard.type('Words')
  await thread.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(thread.getByRole('button', { name: 'Keep writing', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(thread.getByRole('textbox', { name: 'Your reply' })).toHaveValue('Words')
  await thread.getByRole('button', { name: 'Cancel', exact: true }).click()
  await thread.getByRole('button', { name: 'Discard draft', exact: true }).click()
  await expect(thread.getByRole('textbox', { name: 'Your reply' })).toBeHidden()
  await expect(focused(page)).toHaveAccessibleName('Reply')
})

test('a refused reply keeps its words and offers the read', async ({ page }) => {
  const { backend, drawer } = await openTalkedOn(page)
  const thread = threadOf(drawer, 'Should the second report')
  await replyOn(thread).click()
  await page.keyboard.type('Refused words')
  backend.failNextWrite()
  await page.keyboard.press('Control+Enter')
  await expect(thread.getByRole('alert')).toContainText('The task changed.')
  await expect(thread.getByRole('textbox', { name: 'Your reply' })).toHaveValue('Refused words')
  await thread.getByRole('button', { name: 'Refresh task', exact: true }).click()
  await expect(thread.getByRole('textbox', { name: 'Your reply' })).toHaveValue('Refused words')
})

test('a question keeps its answer apart from what is said under it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 900 })
  const { backend, card, drawer, requests } = await openQuestion(page, [asked()])
  await expect(card).toBeVisible()
  await drawer.getByRole('button', { name: 'Reply', exact: true }).click()
  await expect(drawer.getByRole('checkbox', { name: 'Mark the thread resolved' })).toHaveCount(0)
  await page.keyboard.type('Which comments?')
  await page.keyboard.press('Control+Enter')
  const written = drawer.locator('.thread-question .reply').filter({ hasText: 'Which comments?' })
  await expect(written).toBeFocused()
  expect(backend.writes.at(-1)).toEqual({
    author: 'user',
    id: backend.item.work_item_id,
    body: 'Which comments?',
    intent_id: expect.any(String),
    reply_to_request: QUESTION_ID,
  })
  expect(requests.writes).toEqual([])
  await expect(card.getByRole('button', { name: 'Send', exact: true })).toBeVisible()
})

test.describe('on a phone in Russian', () => {
  test.use({ locale: 'ru-RU' })

  test('every state of a thread fits its width, its words whole', async ({ page }) => {
    const { backend, drawer } = await openTalkedOn(page, 390)
    backend.item.comments.push(
      root(30, 'Очень-длинное-слово-без-пробелов-которое-не-должно-раздвинуть-карточку'.repeat(3)),
      reply(31, 30, 'ответ-без-пробелов'.repeat(12)),
    )
    await page.reload()
    const thread = threadOf(drawer, 'Должно-раздвинуть'.toLowerCase()).first()
    await expect(thread).toBeVisible()
    await expect(drawer.getByLabel('Какие ветки показывать', { exact: true })).toHaveCount(0)
    await expect(drawer.getByRole('button', { name: /^(Разобрано|Снять отметку)$/u })).toHaveCount(
      0,
    )
    const fits = async (where: string) => {
      await expectNoSilentClipping(page, where)
      const overflow = await drawer.evaluate((node) => node.scrollWidth - node.clientWidth)
      expect(overflow, where).toBeLessThanOrEqual(0)
    }
    await fits('the feed')
    await thread.getByRole('button', { name: 'Ответить', exact: true }).first().click()
    await expect(thread.locator('.reply-composer')).toBeVisible()
    await expect(thread.locator('.reply-composer').getByRole('checkbox')).toHaveCount(0)
    await fits('a reply being written')
  })
})

for (const colorScheme of ['light', 'dark'] as const) {
  test(`a thread's edge survives the ${colorScheme} forced palette`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, forcedColors: 'active' })
    const { drawer } = await openTalkedOn(page)
    const edge = await drawer
      .locator('.thread-entry')
      .first()
      .evaluate((node) => getComputedStyle(node).outlineStyle)
    expect(edge).toBe('solid')
  })
}
