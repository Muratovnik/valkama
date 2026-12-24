/**
 * «Open session» on a row of the list of work going on now whose item a session stands
 * behind: a target as big as the pin beside it, a small square on the rail
 * at 1280 and a finger's square in the phone's panel at 390, in English and in Russian; named
 * after the item whose session it opens. The control and «Read the conversation» have stable places
 * before hover, while navigating with Tab and during an open request. A local session's own
 * row reads its conversation, with neither a pin nor «Open session».
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import { NAV_WIDTH_STORAGE_KEY } from '@/shared/lib/shellLayout.ts'

import { busyFrame, liveSession } from '../support/liveFrame.ts'
import { installBackend } from './backend.ts'
import { settled } from './documentBeside.ts'
import { installLiveStreams, liveRow } from './liveWorkPage.ts'
import { globalScope } from './planningFixtures.ts'
import { test } from './test.ts'

const SETTINGS = serializePlatformRoute({ module_id: 'settings', scope: globalScope })

/** The busy frame with a session behind MAIN-12, pinned so that its pin stands on a phone too. */
function frame() {
  const busy = busyFrame()
  const row = busy.spaces[0].rows.find((each) => each.reference === 'MAIN-12')
  if (row) {
    row.executor = liveSession('00000000-0000-4000-8000-000000000201').executor
    row.pinned = true
  }
  return busy
}

async function open(page: Page, width: number, height = 900) {
  await page.setViewportSize({ width, height })
  await installBackend(page)
  const streams = await installLiveStreams(page)
  await page.goto(SETTINGS)
  await expect.poll(() => streams.open()).toHaveLength(1)
  await streams.live(frame())
  await page.evaluate(() => document.fonts.ready)
  if (width > 760) return { within: '.nav-work-list', streams }
  await page.locator('.nav-work-rail').click()
  await settled(page.getByRole('dialog', { name: /^(Live queue|Очередь)$/u }))
  return { within: '.side-panel-body', streams }
}

for (const [source, ending] of [
  ['Answer a review in one form', '0201'],
  ['Session 0101', '0101'],
]) {
  test(`opening ${source} from the phone queue reveals the selected transcript`, async ({
    page,
  }) => {
    await open(page, 390, 750)
    await page.route('**/api/session-transcript?*', (route) =>
      route.fulfill({
        json: {
          state: 'ready',
          entries: [
            {
              id: 'sample',
              kind: 'assistant',
              text: new URL(route.request().url()).searchParams.get('session_id'),
            },
          ],
          skipped: 0,
          before: null,
          after: '',
          live: false,
        },
      }),
    )
    const queue = page.getByRole('dialog', { name: 'Live queue' })
    await queue
      .getByRole('button', { name: new RegExp(`Read the conversation, .*${source}`, 'u') })
      .click()
    await expect(queue).toBeHidden()
    const feed = page.getByRole('region', { name: 'Conversation', exact: true })
    await expect(feed).toContainText(`00000000-0000-4000-8000-00000000${ending}`)
    await expect(feed).toBeFocused()
    await expect(feed).toBeInViewport()
  })
}

const size = (part: Locator) =>
  part.evaluate((node) => {
    const { height, width } = node.getBoundingClientRect()
    return { height, width }
  })

/**
 * A rail row's widths and what must stay put: the row's inner width, its lead, the link, the
 * title and the line under it, the actions, and the row's height with the x of the lead, the
 * number and the pin.
 */
const rowLayout = (row: Locator) =>
  row.evaluate((node) => {
    const style = getComputedStyle(node)
    const box = (selector: string) =>
      node.querySelector(selector)?.getBoundingClientRect() ?? new DOMRect()
    return {
      inner:
        node.clientWidth -
        Number.parseFloat(style.paddingLeft) -
        Number.parseFloat(style.paddingRight),
      lead: box('.nav-row-lead').width,
      link: box('.nav-row-link').width,
      linkHeight: box('.nav-row-link').height,
      title: box('.nav-row-title').width,
      detail: box('.nav-row-detail').width,
      open: box('.nav-row-open').width,
      transcript: box('.nav-transcript-action').width,
      still: {
        height: node.getBoundingClientRect().height,
        lead: box('.nav-row-lead').x,
        number: box('.nav-row-number').x,
        pin: box('.nav-row-pin').x,
      },
    }
  })

const tokenOf = (page: Page, name: string) =>
  page.evaluate(
    (property) =>
      Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(property)),
    name,
  )

for (const { locale, name } of [
  { locale: 'en-US', name: 'Open the session of MAIN-12 Answer a review in one form' },
  { locale: 'ru-RU', name: 'Открыть сессию MAIN-12 Answer a review in one form' },
]) {
  test.describe(`«Open session» on a row, ${locale}`, () => {
    test.use({ locale })

    // The pin's size: the pointer's least target on the rail, a finger's square on a phone.
    for (const { width, side } of [
      { width: 1280, side: '--space-6' },
      { width: 390, side: '--size-control-target' },
    ]) {
      test(`is as big a target as the pin and says whose session it opens, at ${width}`, async ({
        page,
      }) => {
        const { within } = await open(page, width)
        const row = liveRow(page, 'MAIN-12', within)
        const control = row.getByRole('button', { name, exact: true })
        await expect(control).toHaveCount(1)
        await expect(control).toBeVisible()
        const pin = await size(row.locator('.nav-row-pin'))
        const opens = await size(control)
        test
          .info()
          .annotations.push({ type: 'measured', description: JSON.stringify({ pin, opens }) })
        expect(opens).toEqual(pin)
        const token = await tokenOf(page, side)
        expect(opens).toEqual({ width: token, height: token })
        // A row with no session behind it has none.
        await expect(liveRow(page, 'MAIN-31', within).locator('.nav-row-open')).toHaveCount(0)
      })
    }

    test('actions keep their places while hovering, tabbing and opening a session', async ({
      page,
    }) => {
      const { within } = await open(page, 1280)
      const row = liveRow(page, 'MAIN-12', within)
      await page.mouse.move(1, 1)
      const rest = await rowLayout(row)
      const column = await tokenOf(page, '--space-6')
      expect(rest.link).toBeCloseTo(rest.inner, 2)
      // The title keeps all the row's width after its lead: the actions take none of it.
      expect(rest.title).toBeCloseTo(rest.inner - rest.lead, 2)
      expect(rest.open).toBe(column)
      expect(rest.transcript).toBe(column)
      expect(await size(liveRow(page, 'MAIN-31', within).locator('.nav-row-link'))).toEqual({
        width: rest.link,
        height: rest.linkHeight,
      })

      await row.locator('.nav-row-title').hover()
      expect(await rowLayout(row)).toEqual(rest)
      test.info().annotations.push({
        type: 'measured',
        description: JSON.stringify(rest),
      })

      // Reached from the keyboard in order: link, transcript, open, pin.
      await page.mouse.move(1, 1)
      // Into the link from the stop before it, so the keyboard, not a script, holds focus.
      await row.locator('.nav-row-link').focus()
      await page.keyboard.press('Shift+Tab')
      await page.keyboard.press('Tab')
      await expect(row.locator('.nav-row-link')).toBeFocused()
      expect(await rowLayout(row)).toEqual(rest)
      await page.keyboard.press('Tab')
      await expect(row.locator('.nav-transcript-action')).toBeFocused()
      expect(await rowLayout(row)).toEqual(rest)
      await page.keyboard.press('Tab')
      await expect(row.getByRole('button', { name, exact: true })).toBeFocused()
      expect(await rowLayout(row)).toEqual(rest)
      await page.keyboard.press('Tab')
      await expect(row.locator('.nav-row-pin')).toBeFocused()
      expect(await rowLayout(row)).toEqual(rest)

      await page.route('**/api/open-plan?*', () => null)
      const control = row.getByRole('button', { name, exact: true })
      await control.click()
      await page.mouse.move(1, 1)
      await expect(control).toHaveAttribute('aria-busy', 'true')
      expect(await rowLayout(row)).toEqual(rest)
    })

    test('a session’s own row reads its conversation and has neither pin nor a second read button', async ({
      page,
    }) => {
      const { within, streams } = await open(page, 1280)
      const session = page.locator(`${within} .nav-row`, {
        has: page.locator('.nav-row-title', { hasText: 'Session 0101' }),
      })
      await expect(session.locator('button.nav-row-link')).toHaveCount(1)
      await expect(session.locator('a')).toHaveCount(0)
      await expect(session.locator('.nav-row-pin, .nav-row-open')).toHaveCount(0)
      await expect(session.getByRole('button')).toHaveCount(1)
      await session.getByRole('button', { name: /Read the conversation|Читать беседу/u }).click()
      await expect(page.getByRole('region', { name: /Conversation|Разговор/u })).toBeVisible()
      const listId = await page.locator(within).getAttribute('id')
      await streams.live({ spaces: [], elsewhere: [] })
      await expect(session).toHaveCount(0)
      await page.keyboard.press('Escape')
      await expect(page.locator(`[aria-controls="${listId}"]`)).toBeFocused()
    })
  })
}

/** A matching accessible name alone cannot show whether the identifier survived the clamp. */
async function visiblePrefix(row: Locator, text: string) {
  const part = row.getByText(new RegExp(`^${text}`, 'u'))
  await expect(part).toBeVisible()
  const fits = await part.evaluate((element, prefix) => {
    const first = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode()
    if (!first?.textContent?.startsWith(prefix)) return false
    const range = document.createRange()
    range.setStart(first, 0)
    range.setEnd(first, prefix.length)
    const word = range.getBoundingClientRect()
    const line = element.getBoundingClientRect()
    return word.width > 0 && word.right <= line.right && word.bottom <= line.bottom + 1
  }, text)
  expect(fits, text).toBe(true)
}

for (const { locale, question, complete } of [
  { locale: 'en-US', question: 'awaiting an answer', complete: 'turn complete' },
  { locale: 'ru-RU', question: 'ждёт ответа', complete: 'ход завершён' },
]) {
  test.describe(`Same folder in ${locale}`, () => {
    test.use({ locale })
    for (const width of [390, 1280]) {
      test(`the queue identifies the session asking for an answer before opening it at ${width}`, async ({
        page,
      }) => {
        await page.addInitScript((key) => localStorage.setItem(key, '288'), NAV_WIDTH_STORAGE_KEY)
        const { within, streams } = await open(page, width)
        const sharedTitle = 'Проверка рабочего представления и возврат к списку задач'
        const sameNamed = frame()
        const finished = liveSession('00000000-0000-4000-8000-000000000311', { title: sharedTitle })
        const asking = liveSession('00000000-0000-4000-8000-000000000312', {
          title: sharedTitle,
          asks: true,
          wait_reason: 'question',
        })
        sameNamed.spaces[0].sessions = [finished, asking]
        await streams.live({
          ...sameNamed,
          turns: { [finished.session]: { state: 'waiting', since: finished.since } },
        })
        await page.mouse.move(1, 1)
        const sessions = page
          .locator(within)
          .getByRole('button', { name: new RegExp(sharedTitle, 'u') })
        await expect(sessions).toHaveCount(2)
        await expect(sessions.first()).toHaveAccessibleName(
          new RegExp(`00000312.*${question}`, 'u'),
        )
        await expect(sessions.last()).toHaveAccessibleName(new RegExp(`00000311.*${complete}`, 'u'))
        await visiblePrefix(sessions.first(), '00000312')
        await visiblePrefix(sessions.last(), '00000311')
        await visiblePrefix(sessions.first(), question)
        await visiblePrefix(sessions.last(), complete)
        const transcript = page.waitForRequest('**/api/session-transcript?*')
        await sessions.first().click()
        const request = await transcript
        expect(new URL(request.url()).searchParams.get('session_id')).toBe(asking.session)
        await expect(page.getByRole('region', { name: /Conversation|Разговор/u })).toBeVisible()
      })
    }
  })
}
