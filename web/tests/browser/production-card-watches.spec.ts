/**
 * The watches waiting on a card, in the built application: Overview lists each by its condition,
 * said in the interface's language from the key and values the server sends beside its English,
 * what it does when the condition comes, until when it waits and which session set it, and the owner cancels any of them, asked first in place. The card then reads its item
 * again, and the cancelled watch is gone; a refused cancel stands in the band under the bar in the
 * server's words. The rows keep to the drawer at a wide, a laptop's and a phone's width. The
 * card's system events say each watch set and how each ended in the interface's language, from
 * the watch the server gives each such event, and the move back to triage a watch made.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { broken, scripted } from '../support/scriptWatches.ts'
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

/** A script that waits for the owner, one that ran and one that broke, each with long words. */
const WRITTEN = `waiting for ${'release-candidate-'.repeat(12)}\n`.repeat(30)
const SCRIPTS = [
  scripted({ state: 'asked', ran_at: null, result: null }),
  scripted({ untrusted_output: WRITTEN }, { watch_id: '00000000-0000-4000-8000-000000000093' }),
  broken(WRITTEN, '00000000-0000-4000-8000-000000000094'),
]

type Sent = Record<string, unknown>

const MOMENT = '00000000-0000-4000-8000-000000000088'
const CLOSED = '00000000-0000-4000-8000-000000000089'
const VALKAMA = { state: 'unconfirmed', source: 'valkama', session_id: null, agent_id: null }
const SETTER = {
  ...VALKAMA,
  state: 'confirmed',
  source: 'claude-hook',
  session_id: SILENCE.by.session_id,
}
const watched = (watch: object) => ({
  condition: SILENCE.condition_message,
  action: 'to_triage',
  outcome: null,
  note: null,
  ...watch,
})
/**
 * A watch set and fired at a moment, its move back to triage, one that expired as its card closed
 * elsewhere and one the owner cancelled, each with the English line an agent reads.
 */
const EVENTS = [
  {
    action: 'watch_set',
    detail: `${SILENCE.watch_id} ${SILENCE.condition}: to_triage`,
    author: 'worker-a',
    at: '2026-08-13T08:00:00Z',
    identity: SETTER,
    watch: watched({}),
  },
  {
    action: 'watch_fired',
    detail: `${MOMENT} the moment came: 2026-08-14T09:00:00Z; back to triage`,
    author: 'valkama',
    at: '2026-08-14T09:00:00Z',
    identity: VALKAMA,
    watch: watched({
      condition: { key: 'moment', values: { at: '2026-08-14T09:00:00Z', quota: false } },
      outcome: {
        key: 'moment',
        values: { at: '2026-08-14T09:00:00Z', quota: false, did: { key: 'to_triage', values: {} } },
      },
    }),
  },
  {
    action: 'transitioned',
    detail: `triage: a watch fired: ${MOMENT}`,
    author: 'valkama',
    at: '2026-08-14T09:00:01Z',
    identity: VALKAMA,
  },
  {
    action: 'watch_expired',
    detail: `${CLOSED} MAIN-7 closed in cancelled; review will not come`,
    author: 'valkama',
    at: '2026-08-14T10:00:00Z',
    identity: VALKAMA,
    watch: watched({
      condition: { key: 'state', values: { reference: 'MAIN-7', state: 'review' } },
      action: 'wake',
      outcome: {
        key: 'closed',
        values: { reference: 'MAIN-7', closed: 'cancelled', state: 'review' },
      },
    }),
  },
  {
    action: 'watch_cancelled',
    detail: `${SIGNAL.watch_id} cancelled by the owner`,
    author: 'user',
    at: '2026-08-14T11:00:00Z',
    identity: { ...VALKAMA, source: 'browser' },
    watch: watched({
      condition: SIGNAL.condition_message,
      action: 'ask',
      outcome: { key: 'cancelled', values: { by: 'owner' } },
    }),
  },
]

/**
 * The card with both watches until a cancel is answered, and with the one not cancelled from
 * then on; every cancel as the server receives it, answered with `answer`.
 */
async function openCard(
  page: Page,
  width: number,
  answer: () => object = () => ({}),
  {
    locale = 'en',
    watches = [SILENCE, SIGNAL],
  }: { locale?: 'en' | 'ru'; watches?: readonly object[] } = {},
) {
  await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width, height: 900 })
  const sent: Sent[] = []
  await installBackend(page, {
    card: (read) => ({
      ...read,
      watches: sent.length ? [SIGNAL] : watches,
      events: [...(read.events as object[]), ...EVENTS],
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
      'Returns the card to triage and wakes the session that set it and those holding the card, if they are open',
    )
    await expect(listed.first()).toContainText('waits until Aug 20')
    await expect(listed.first()).toContainText('set by session')
    await expect(listed.nth(1)).toContainText('Asks the owner and wakes the session that set it')
    await expect(listed.nth(1)).toContainText('set by subagent a7f3c19e of session')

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
  const { drawer } = await openCard(page, 390, undefined, { locale: 'ru' })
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
    'Вернёт карточку в разбор и разбудит поставившую сессию и исполнителей карточки, если они открыты',
  )
  await expect(listed.first()).toContainText('поставила сессия')
  await expect(listed.nth(1)).toContainText('Спросит владельца и разбудит поставившую сессию')
  await expect(listed.nth(1)).toContainText('поставил субагент a7f3c19e сессии')
  await keepsToDrawer(page, drawer, /^Наблюдатели/, /^Снять наблюдатель: /)
  await listed.first().scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('watches-390-ru.png'), animations: 'disabled' })
})

const SAID = [
  [
    1680,
    'en',
    {
      said: [/^Waits for your approval/u, /the condition has not come$/u, /it exited 2$/u],
      output: 'What the script wrote (untrusted text)',
      revoke: 'Take the approval back',
      asks: 'Every watch that waits on it ends',
    },
  ],
  [
    390,
    'ru',
    {
      said: [/^Ждёт вашего одобрения/u, /условие пока не наступило$/u, /код выхода 2$/u],
      output: 'Что вывел скрипт (недоверенный текст)',
      revoke: 'Отозвать одобрение',
      asks: 'Все наблюдатели, которые его ждут, завершатся',
    },
  ],
] as const
for (const [width, locale, words] of SAID) {
  test(`at ${width}px in ${locale} a script says what it waits for, how it ran and how it broke`, async ({
    page,
  }, info) => {
    const { drawer } = await openCard(page, width, undefined, { locale, watches: SCRIPTS })
    const listed = rows(drawer)
    await expect(listed).toHaveCount(3)
    for (const [at, said] of words.said.entries())
      await expect(listed.nth(at).locator('[data-watch-part="script"]')).toHaveText(said)
    await expect(drawer.getByRole('button', { name: words.revoke })).toHaveCount(1)

    const ran = listed.nth(1)
    await ran.getByRole('button', { name: words.output }).click()
    await expect(ran.locator('.watch-written')).toBeVisible()
    await ran.getByRole('button', { name: words.revoke }).click()
    await expect(ran.getByRole('group')).toContainText(words.asks)
    const frame = await box(drawer)
    for (const row of await listed.all()) {
      const { right } = await box(row)
      expect(right).toBeLessThanOrEqual(frame.right)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      width,
    )
    await expectNoSilentClipping(page, `scripts at ${width}`, '.drawer')
    await listed.first().scrollIntoViewIfNeeded()
    await page.screenshot({
      path: info.outputPath(`watch-scripts-${width}.png`),
      animations: 'disabled',
    })
  })
}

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

test('in Russian at 390px the system events say each watch set and how each ended', async ({
  page,
}, info) => {
  const { drawer } = await openCard(page, 390, undefined, { locale: 'ru' })
  await drawer.getByRole('tab', { name: 'История', exact: true }).click()
  const details = drawer.locator('.entry-detail')
  // A moment and a state are named as everywhere on the card, so only their shape is held here.
  const said = [
    `когда в ${workItemRef.reference} 2 дня не будет ничего нового: вернуть в разбор`,
    /^наступил момент: .+; карточка вернулась в разбор$/u,
    /: сработал наблюдатель$/u,
    /^MAIN-7 закрыта в состоянии «[^»]+»; «[^»]+» уже не наступит$/u,
    'снят владельцем',
  ]
  await expect(details.first()).toBeVisible()
  for (const words of said) await expect(details.filter({ hasText: words })).toHaveCount(1)
  await expect(details.filter({ hasText: /cancelled|review/u })).toHaveCount(0)
  // None of the server's English lines stands in a row: each is said from its key and values.
  for (const event of EVENTS) {
    const english = event.detail.slice(event.detail.indexOf(' ') + 1)
    await expect(details.filter({ hasText: english })).toHaveCount(0)
  }
  const width = page.viewportSize()?.width ?? 0
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  await details.filter({ hasText: 'снят владельцем' }).scrollIntoViewIfNeeded()
  await page.screenshot({
    path: info.outputPath('watch-history-390-ru.png'),
    animations: 'disabled',
  })
})
