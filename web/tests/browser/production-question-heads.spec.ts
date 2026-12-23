/**
 * A block of questions on show in «Needs my answer»: its head stays at the top of its pane while
 * its questions scroll, with the comment on the whole block in it and the task's number as the
 * way to the task. The way from block to block is in the section's head
 * (`production-question-counter.spec.ts`).
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import type { InputRequestEntry, InputRequestField } from '@/shared/api/inputRequestModel.ts'

import { REVIEW_PROMPT, reviewFields } from '../support/reviewQuestion.ts'
import { box } from './editorPage.ts'
import { firstOnShow, openRequests, showQuestion } from './inboxPage.ts'
import { asked, routeField } from './questionBackend.ts'
import { openQuestion } from './questionPage.ts'
import { test } from './test.ts'

const field = (id: string, label: string): InputRequestField => ({ ...routeField, id, label })
const BLOCKS = [
  { id: '88888888-8888-4888-8888-888888888881', title: 'First block', labels: ['Alpha', 'Beta'] },
  { id: '88888888-8888-4888-8888-888888888882', title: 'Second block', labels: ['Gamma'] },
  {
    id: '88888888-8888-4888-8888-888888888883',
    title: 'Third block',
    labels: ['Delta', 'Epsilon', 'Zeta'],
  },
]
const blocks = (): InputRequestEntry[] =>
  BLOCKS.map((block, index) =>
    asked({
      request_id: block.id,
      title: block.title,
      // The list puts the newest first: the first block is asked last.
      created_at: `2026-10-24T1${BLOCKS.length - index}:00:00Z`,
      fields: block.labels.map((label) => field(label.toLowerCase(), label)),
    }),
  )

async function openList(page: Page, entries: InputRequestEntry[], width: number) {
  await page.setViewportSize({ width, height: 844 })
  // A step scrolls at once, so where it lands is read when it has landed.
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const opened = await openQuestion(page, entries)
  await page.keyboard.press('Escape')
  await expect(opened.drawer).toHaveCount(0)
  const section = await openRequests(page)
  // Measure only after the list is drawn.
  await expect(section.locator('.request-row')).toHaveCount(entries.length)
  return { ...opened, section, scroller: section.locator('.request-reader') }
}

const question = (scope: Locator, label: string) =>
  scope.locator('.request-field').filter({ hasText: label })

async function gap(before: Locator, after: Locator) {
  const start = await box(before)
  const end = await box(after)
  return end.y - start.y - start.height
}

test('a short question reads continuously from its title to the answer on a phone', async ({
  page,
}) => {
  const { section } = await openList(
    page,
    [asked({ title: 'Client colors', prompt: 'Needs decision', fields: [routeField] })],
    390,
  )
  const card = await showQuestion(section, 'Client colors')
  const title = card.getByRole('heading', { name: 'Client colors' })
  const author = card.locator('.request-meta')
  const prompt = card.locator('.request-prompt')
  const fields = card.locator('.request-fields')
  const send = card.getByRole('button', { name: 'Send', exact: true })
  expect.soft(Math.round(await gap(card.locator('.request-context'), title))).toBe(8)
  expect.soft(Math.round(await gap(title, author))).toBe(8)
  expect.soft(Math.round(await gap(author, prompt))).toBe(12)
  expect.soft(Math.round(await gap(prompt, fields))).toBe(12)
  expect(Math.round(await gap(fields, send))).toBe(12)
})

/** Where the list stands in the section, in every frame since the page's first. */
async function watchListTop(page: Page) {
  await page.addInitScript(() => {
    const tops: number[] = []
    ;(window as unknown as { listTops: number[] }).listTops = tops
    const frame = () => {
      const list = document.querySelector<HTMLElement>('.inbox .request-list')
      const section = list?.closest('.inbox')
      if (section && list?.querySelector('[data-request-waiting]'))
        tops.push(list.getBoundingClientRect().top - section.getBoundingClientRect().top)
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })
  return () =>
    page.evaluate(async () => {
      await new Promise(requestAnimationFrame)
      return (window as unknown as { listTops: number[] }).listTops
    })
}

async function lateList(page: Page) {
  await page.route(/\/assets\/RequestList-[\w-]+\.js$/u, async (route) => {
    await page.locator('.inbox .platform-state-panel[aria-busy="true"]').waitFor()
    await route.continue()
  })
}

for (const width of [1280, 390] as const) {
  for (const [when, prepare] of [
    ['on first paint', async () => {}],
    ['after a delayed download', lateList],
  ] as const) {
    test(`navigation leaves the list in place ${when} at ${width}`, async ({ page }) => {
      const tops = await watchListTop(page)
      await prepare(page)
      const { section } = await openList(page, blocks(), width)
      const waiting = section.locator('.request-toolbar .request-status')
      await expect(waiting).toHaveText('Waiting for an answer: 3')
      const positions = await tops()
      expect(positions.length).toBeGreaterThan(0)
      expect(Math.max(...positions) - Math.min(...positions)).toBeLessThan(1)
    })
  }

  test(`a block's head stays at the top while its questions scroll, with its comment, at ${width}`, async ({
    page,
  }) => {
    const { section, scroller } = await openList(page, blocks(), width)
    const third = await showQuestion(section, 'Third block')
    const head = third.locator('.request-header')
    // The comment on the whole block is named by the block, and no foot holds one.
    const press = head.getByRole('button', {
      name: 'Comment on the block of questions: Third block',
      exact: true,
    })
    await expect(press).toHaveAttribute('data-tooltip', 'Comment on the block of questions')
    await expect(press).toHaveClass(/(?:^|\s)request-note-toggle(?:\s|$)/u)
    await expect(section.locator('.request-foot .request-note-toggle')).toHaveCount(0)
    // The number in the head is the way to the task; no button says it again.
    await expect(head.getByRole('link', { name: /MAIN-264/u })).toBeVisible()
    await expect(section.getByRole('button', { name: 'Open task' })).toHaveCount(0)

    const panel = await box(scroller)
    const last = question(third, 'Zeta')
    // Scrolled until the last question stands under where the head would have gone.
    await last.evaluate((node) => node.scrollIntoView({ block: 'start' }))
    await expect(head).toBeInViewport()
    const stuck = await box(head)
    expect(Math.abs(stuck.y - panel.y), 'the head at the very top of the list').toBeLessThan(1)
    // The press stays on the axis of the head's first line.
    const line = await box(head.locator('.request-context'))
    const glyph = await box(press)
    expect(Math.abs(glyph.y + glyph.height / 2 - (line.y + line.height / 2))).toBeLessThanOrEqual(1)
    // Pressed, it opens the comment at the end of the block, where focus goes.
    await press.click()
    await expect(
      third.getByRole('textbox', { name: 'Comment on the block of questions', exact: true }),
    ).toBeFocused()
  })
}

/**
 * The task's number in a block's head is one word: narrowed a pixel at a time, the head never
 * stands it on two lines. On a phone a head ended one line on «MAIN-» and began the next on
 * the number, where the browser offers a break after the hyphen.
 */
test('the task’s number in a block’s head never breaks at its hyphen', async ({ page }) => {
  const { section } = await openList(page, blocks(), 390)
  const third = await showQuestion(section, 'Third block')
  const context = third.locator('.request-context')
  await expect(context.getByRole('link', { name: /MAIN-264/u })).toBeVisible()
  const split = await context.evaluate((element) => {
    const line = element as HTMLElement
    const reference = line.querySelector('.rich-reference')
    if (!reference) return ['no reference']
    const found: string[] = []
    line.style.flex = '0 0 auto'
    for (let room = Math.floor(line.getBoundingClientRect().width); room >= 80; room -= 1) {
      line.style.width = `${room}px`
      const tops = new Set(
        [...reference.getClientRects()]
          .filter((part) => part.width > 0)
          .map((part) => Math.round(part.top)),
      )
      if (tops.size > 1) found.push(`${room}px`)
    }
    line.style.flex = ''
    line.style.width = ''
    return found
  })
  expect(split).toEqual([])
})

test('a review on show keeps its count under the block’s head and its foot at the bottom', async ({
  page,
}) => {
  const { section, scroller } = await openList(
    page,
    [asked({ prompt: REVIEW_PROMPT, fields: reviewFields, title: 'Review of the checks' })],
    1280,
  )
  await firstOnShow(section)
  const card = section.locator('.request-card')
  await expect(card.locator('.request-point')).toHaveCount(18)
  const panel = await box(scroller)
  await scroller.evaluate((node) => {
    node.scrollTop = node.scrollHeight * 0.5
  })
  const head = await box(card.locator('.request-header'))
  const count = await box(card.locator('.request-review-head'))
  const foot = await box(card.locator('footer.request-foot'))
  expect(Math.abs(head.y - panel.y)).toBeLessThan(1)
  expect(Math.abs(count.y - (head.y + head.height))).toBeLessThanOrEqual(1)
  expect(Math.abs(foot.y + foot.height - (panel.y + panel.height))).toBeLessThanOrEqual(1)
  // Nothing the keyboard reaches stands under any of them.
  await card.getByRole('button', { name: 'Accept recommended', exact: true }).focus()
  const covered: string[] = []
  for (const key of [
    ...Array.from({ length: 30 }, () => 'Tab'),
    ...Array.from({ length: 30 }, () => 'Shift+Tab'),
  ]) {
    await page.keyboard.press(key)
    // The browser's own scroll comes first; what moves focus clear of a stuck part, next.
    await page.evaluate(() => new Promise(requestAnimationFrame))
    const under = await card.evaluate((root) => {
      const active = document.activeElement
      if (!(active instanceof HTMLElement) || !root.contains(active)) return []
      const a = active.getBoundingClientRect()
      return [...root.querySelectorAll<HTMLElement>('[data-stuck-edge]')]
        .filter((edge) => !edge.contains(active) && !active.contains(edge))
        .filter((edge) => {
          const b = edge.getBoundingClientRect()
          return a.top < b.bottom && b.top < a.bottom
        })
        .map((edge) => edge.className)
    })
    covered.push(...under.map((edge) => `${key} under ${edge}`))
  }
  expect(covered).toEqual([])
})
