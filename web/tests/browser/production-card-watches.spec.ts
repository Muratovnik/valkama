/**
 * The watches waiting on a card, in the built application: Overview lists each by its condition,
 * said in the interface's language from the key and values the server sends beside its English,
 * what it does when the condition comes, until when it waits and which session set it, and the owner cancels any of them, asked first in place. The card then reads its item
 * again, and the cancelled watch is gone; a refused cancel stands in the band under the bar in the
 * server's words. The rows keep to the drawer at a wide, a laptop's and a phone's width.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'
import { test } from './test.ts'

const CARD = serializePlatformRoute({
  module_id: 'planning',
  scope: spaceScope,
  entity: planningWorkItemEntity(workItemRef),
})
const CANCEL = '/api/planning/work-item/watch/cancel'

const SILENCE = {
  watch_id: '00000000-0000-4000-8000-000000000086',
  on: 'silence',
  condition: `when ${workItemRef.reference} stands 2 days with nothing new`,
  condition_message: {
    key: 'silence',
    values: { reference: workItemRef.reference, question: null, days: 2 },
  },
  action: 'to_triage',
  wakes: 'all',
  by: { session_id: '0f1e2d3c-4b5a-4968-8778-000000000001', agent_id: null },
  since: '2026-08-13T08:00:00Z',
  expires_at: '2026-08-20T12:00:00Z',
  state: 'waiting',
}
/** A subagent's watch on a signal, its words the longest a row of the fixture carries. */
const SIGNAL = {
  ...SILENCE,
  watch_id: '00000000-0000-4000-8000-000000000087',
  on: 'signal',
  condition: 'on the signal release-candidate-artifacts-uploaded',
  condition_message: { key: 'signal', values: { signal: 'release-candidate-artifacts-uploaded' } },
  action: 'ask',
  wakes: 'setter',
  by: {
    session_id: '0f1e2d3c-9999-4968-8778-000000000002',
    agent_id: 'a7f3c19e0b2d4e51',
  },
}

type Sent = Record<string, unknown>

/**
 * The card with both watches until a cancel is answered, and with the one not cancelled from
 * then on; every cancel as the server receives it, answered with `answer`.
 */
async function openCard(
  page: Page,
  width: number,
  answer: () => object = () => ({}),
  locale: 'en' | 'ru' = 'en',
) {
  await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width, height: 900 })
  const sent: Sent[] = []
  await installBackend(page, {
    card: (read) => ({
      ...read,
      watches: sent.length ? [SIGNAL] : [SILENCE, SIGNAL],
    }),
  })
  await page.route(`**${CANCEL}`, async (route) => {
    const body = route.request().postDataJSON() as Sent
    const reply = answer()
    if (!('error' in reply)) sent.push(body)
    await route.fulfill(
      'error' in reply ? { status: 404, json: reply } : { json: { ...SILENCE, ...reply } },
    )
  })
  await page.goto(CARD)
  const drawer = page.locator('.drawer')
  await expect(drawer.locator('.card-facts')).toBeVisible()
  await expect(drawer).toHaveCSS('transform', 'none')
  await page.evaluate(() => document.fonts.ready)
  return { drawer, sent }
}

const rows = (drawer: Locator) => drawer.locator('[data-watch]')

/** Where each line of an element's words is drawn, by a Range over them, top to bottom. */
const drawnLines = (target: Locator) =>
  target.evaluate((node) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    const lines: { bottom: number; left: number; top: number }[] = []
    for (const rect of range.getClientRects()) {
      if (rect.width === 0) continue
      const same = lines.find((line) => Math.abs(line.top - rect.top) < rect.height / 2)
      if (same) same.left = Math.min(same.left, rect.left)
      else lines.push({ top: rect.top, bottom: rect.bottom, left: rect.left })
    }
    return lines.toSorted((one, other) => one.top - other.top)
  })

async function box(target: Locator) {
  const bounds = await target.boundingBox()
  if (!bounds) throw new Error('not laid out')
  return { ...bounds, right: bounds.x + bounds.width }
}

/**
 * Every row and its cancel stand inside the drawer, each row starting where the section's heading
 * does, and nothing on the page is cut without a sign of it.
 */
async function keepsToDrawer(page: Page, drawer: Locator, heading: RegExp, cancel: RegExp) {
  const listed = rows(drawer)
  await expect(listed).toHaveCount(2)
  const frame = await box(drawer)
  const head = await box(drawer.getByRole('heading', { name: heading }))
  for (const row of await listed.all()) {
    const bounds = await box(row)
    expect(bounds.x, 'a row starts where the heading starts').toBeCloseTo(head.x, 0)
    expect(bounds.right).toBeLessThanOrEqual(frame.right)
    const press = await box(row.getByRole('button', { name: cancel }))
    expect(press.right).toBeLessThanOrEqual(frame.right)
    // The cancel stands on the condition's first line, centred on it within a pixel: the words'
    // drawn box is the font's, which sits within the line's box, not centred in it to the pixel.
    const [first] = await drawnLines(row.locator('[data-watch-part="condition"]'))
    const offCentre = press.y + press.height / 2 - (first.top + first.bottom) / 2
    expect(Math.abs(offCentre), 'the cancel on the first line').toBeLessThanOrEqual(1)
    // Every line of what it does, until when and who set it starts where the condition does.
    const details = row.locator('[data-watch-part="detail"]')
    await expect(details).toHaveCount(2)
    for (const detail of await details.all())
      for (const line of await drawnLines(detail))
        expect(line.left, 'a quiet line on the edge of the condition').toBeCloseTo(first.left, 0)
  }
  const width = page.viewportSize()?.width ?? 0
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  await expectNoSilentClipping(page, `watches at ${width}`, '.drawer')
}

for (const width of [1680, 1024, 390]) {
  test(`at ${width}px each watch says its condition, what it does, until when and who set it`, async ({
    page,
  }, info) => {
    const { drawer } = await openCard(page, width)
    const listed = rows(drawer)
    await expect(listed).toHaveCount(2)
    await expect(listed.first()).toContainText(SILENCE.condition)
    await expect(listed.first()).toContainText(
      'Returns the card to triage and wakes the session that set it and those holding the card',
    )
    await expect(listed.first()).toContainText('waits until Aug 20, 2026')
    await expect(listed.first()).toContainText('set by session 0f1e2d3c-4b5a')
    await expect(listed.nth(1)).toContainText('Asks the owner and wakes the session that set it')
    await expect(listed.nth(1)).toContainText('set by subagent a7f3c19e of session 0f1e2d3c-9999')

    await keepsToDrawer(page, drawer, /^Watches/, /^Cancel the watch: /)

    await listed.first().scrollIntoViewIfNeeded()
    await page.screenshot({ path: info.outputPath(`watches-${width}.png`), animations: 'disabled' })
    await listed
      .first()
      .getByRole('button', { name: /^Cancel the watch: / })
      .click()
    await expect(listed.first().getByRole('group')).toContainText('It will not fire')
    await page.screenshot({
      path: info.outputPath(`watches-${width}-asking.png`),
      animations: 'disabled',
    })
  })
}

test('in Russian at 390px the rows say the same in the interface’s words and keep to the drawer', async ({
  page,
}, info) => {
  const { drawer } = await openCard(page, 390, undefined, 'ru')
  const listed = rows(drawer)
  await expect(listed).toHaveCount(2)
  // The condition is said in the interface's words from its key and values, not the server's
  // English, in the row and in the name of its cancel.
  const silence = `когда в ${workItemRef.reference} 2 дня не будет ничего нового`
  await expect(listed.first().locator('[data-watch-part="condition"]')).toHaveText(silence)
  await expect(listed.first()).not.toContainText(SILENCE.condition)
  await expect(
    listed.first().getByRole('button', { name: `Снять наблюдатель: ${silence}` }),
  ).toBeVisible()
  await expect(listed.nth(1).locator('[data-watch-part="condition"]')).toHaveText(
    'по сигналу release-candidate-artifacts-uploaded',
  )
  await expect(listed.first()).toContainText(
    'Вернёт карточку в разбор и разбудит поставившую сессию и исполнителей карточки',
  )
  await expect(listed.first()).toContainText('поставила сессия 0f1e2d3c-4b5a')
  await expect(listed.nth(1)).toContainText('Спросит владельца и разбудит поставившую сессию')
  await expect(listed.nth(1)).toContainText('поставил субагент a7f3c19e сессии 0f1e2d3c-9999')
  await keepsToDrawer(page, drawer, /^Наблюдатели/, /^Снять наблюдатель: /)
  await listed.first().scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('watches-390-ru.png'), animations: 'disabled' })
})

test('the owner’s cancel is asked first, sent, and the watch is gone on the read after it', async ({
  page,
}) => {
  const { drawer, sent } = await openCard(page, 1024, () => ({ state: 'cancelled' }))
  const listed = rows(drawer)
  await expect(listed).toHaveCount(2)
  await listed
    .first()
    .getByRole('button', { name: `Cancel the watch: ${SILENCE.condition}` })
    .click()
  const question = listed.first().getByRole('group')
  await expect(question).toContainText('Cancel this watch?')
  expect(sent).toHaveLength(0)

  await question.getByRole('button', { name: 'Cancel the watch', exact: true }).click()
  await expect(listed).toHaveCount(1)
  await expect(listed.first()).toHaveAttribute('data-watch', SIGNAL.watch_id)
  expect(sent).toEqual([{ author: 'user', id: workItemRef.reference, watch_id: SILENCE.watch_id }])
})

test('a refused cancel stands under the bar in the server’s words, and the watch stays', async ({
  page,
}, info) => {
  const reason = `the watch ${SILENCE.watch_id} is fired`
  const { drawer } = await openCard(page, 390, () => ({
    error: { code: 'watch_not_found', message: reason },
  }))
  const listed = rows(drawer)
  await listed
    .first()
    .getByRole('button', { name: `Cancel the watch: ${SILENCE.condition}` })
    .click()
  await listed
    .first()
    .getByRole('group')
    .getByRole('button', { name: 'Cancel the watch', exact: true })
    .click()
  const refusal = drawer.getByRole('alert').filter({ hasText: 'The watch was not cancelled' })
  await expect(refusal).toContainText(reason)
  await expect(listed).toHaveCount(2)
  await page.screenshot({
    path: info.outputPath('watches-refused-390.png'),
    animations: 'disabled',
  })
})
