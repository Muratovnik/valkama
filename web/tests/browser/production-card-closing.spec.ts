/**
 * Closing work and putting it off from its card, in the built application.
 *
 * A move that closes work or puts it off is not sent as it is chosen from the state's menu:
 * putting off asks until when and why in a window, where saying the last of them moves nothing,
 * a task's cancel asks its reason in place, and a goal's cancel lists what closes with it first.
 * That list is the server's: when the work under the goal changed between reading it and
 * pressing, the server refuses again with the new list, and the window shows it, marked, and asks
 * again. A goal awaiting confirmation is confirmed against its conditions or its description; one
 * whose work opened again while it was confirmed says it is at work again and has nothing to
 * confirm. A step a former holder marked is confirmed beside its mark.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import type { BackendOptions } from './backend.ts'
import { motionsEnded } from './frames.ts'
import { spaceRef, spaceScope, workItem, workItemRef } from './planningFixtures.ts'
import { expectMissedReason } from './reasonField.ts'
import {
  CHANGED_LIST,
  CHILDREN_OPEN,
  closingSpace,
  CONDITIONS,
  conditionsGoal,
  deferredCard,
  descriptionGoal,
  FIRST_LIST,
  goalCard,
  markedCard,
} from './served/closing.ts'
import { stepBoxOffsets } from './stepBoxes.ts'
import { test } from './test.ts'
import {
  eitherUnderTheCount,
  expectPutOff,
  openDefer,
  openStateMenu,
  placesIn,
  stayedPut,
  UNTIL_WORDS,
  untilFields,
} from './untilChoice.ts'

const CARD = serializePlatformRoute({
  module_id: 'planning',
  scope: spaceScope,
  entity: planningWorkItemEntity(workItemRef),
})
const shot = (path: string) => ({ path, animations: 'disabled' as const })
type Sent = Record<string, unknown>
const byOwner = { author: 'user', id: workItemRef.reference }
/** A write that takes a task from the session holding it: the window names who that is. */
const knowingly = { ...byOwner, force: true }
const confirmed = { ...byOwner, expected_revision: workItem.revision }

async function openCard(page: Page, width: number, options: BackendOptions, height = 900) {
  await page.setViewportSize({ width, height })
  await installBackend(page, options)
  await page.goto(CARD)
  const drawer = page.locator('.drawer')
  await expect(drawer.locator('.card-facts')).toBeVisible()
  // The drawer slides in: measured on its way, it stands past the window's edge.
  await motionsEnded(drawer)
  return drawer
}

/** Every write to `path`, in order, each answered as `answer` says for its place. */
async function writes(
  page: Page,
  path: string,
  answer: (index: number) => { json?: object; status?: number } = () => ({}),
) {
  const sent: Sent[] = []
  await page.route(`**${path}`, async (route) => {
    sent.push(route.request().postDataJSON() as Sent)
    const { status = 200, json = {} } = answer(sent.length - 1)
    await route.fulfill({ status, json })
  })
  return sent
}

/** Nothing on the page is wider than the window, and `box` stands inside it. */
async function fitsWindow(page: Page, box: Locator) {
  const width = page.viewportSize()?.width ?? 0
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  const rect = await box.boundingBox()
  expect(rect?.x).toBeGreaterThanOrEqual(0)
  expect((rect?.x ?? 0) + (rect?.width ?? 0)).toBeLessThanOrEqual(width)
}

/** The card with the window that puts it off open; once that is sent, it reads put off so. */
async function puttingOff(page: Page, width: number, waits: object = {}) {
  let deferred = false
  const drawer = await openCard(page, width, {
    space: closingSpace,
    card: (read) => (deferred ? deferredCard(read, waits) : read),
  })
  const sent = await writes(page, '/api/planning/work-item/defer', () => {
    deferred = true
    return {}
  })
  return { dialog: await openDefer(page, drawer), drawer, sent }
}

for (const width of [1280, 390]) {
  test(`a task is cancelled with its reason, asked in place, at ${width}px`, async ({
    page,
  }, info) => {
    const drawer = await openCard(page, width, { space: closingSpace })
    const sent = await writes(page, '/api/planning/work-item/apply')
    await openStateMenu(page, drawer)
    await page.getByRole('option', { name: 'Dropped' }).click()

    const strip = drawer.locator('[data-closing="cancel-task"]')
    await expect(strip.getByRole('textbox')).toBeFocused()
    await expect(strip).toContainText('Cancel MAIN-264? It closes as «Dropped».')
    const press = strip.getByRole('button', { name: 'Cancel task' })
    await press.click()
    await expectMissedReason(strip, 'Say why it is cancelled.')
    expect(sent).toEqual([])

    await strip.getByRole('textbox').fill('Duplicate of MAIN-265')
    await expect(strip.locator('.field-error')).toHaveCount(0)
    await fitsWindow(page, strip)
    await drawer.screenshot(shot(info.outputPath(`confirm-${width}-cancel-task.png`)))
    await press.click()
    await expect.poll(() => sent.length).toBe(1)
    expect(sent[0]).toMatchObject({
      ...confirmed,
      summary: { why: 'Duplicate of MAIN-265' },
      transition: { state: 'dropped', reason: 'Duplicate of MAIN-265' },
    })
    await expect(strip).toHaveCount(0)
  })
}

for (const width of [1280, 620, 390]) {
  test(`a task is put off until a day, and its card says until when, at ${width}px`, async ({
    page,
  }, info) => {
    const { dialog, drawer, sent } = await puttingOff(page, width)
    const press = dialog.locator('button[type="submit"]')
    await expect(press).toBeDisabled()
    await dialog.getByLabel('Until a day').fill('2099-01-02')
    await expect(press).toBeDisabled()
    const why = dialog.getByLabel('Why it waits')
    // Saying the last thing takes the reason away and moves nothing: the window is centred, and
    // its shrinking moved the fields under the hand.
    await motionsEnded(dialog)
    const places = () => placesIn(page.locator('body'), dialog, UNTIL_WORDS.en, [why, press])
    const asked = await places()
    await why.fill('After the release')
    await expect(press).toBeEnabled()
    stayedPut(await places(), asked)
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await openDefer(page, drawer)
    await expect(why).toHaveValue('After the release')
    await expect(dialog.getByLabel('Until a day')).toHaveValue('2099-01-02')
    const then = dialog.getByRole('radiogroup', { name: 'When that comes' })
    await expect(then.getByRole('radio', { name: 'Back to work' })).toBeChecked()
    await expect(press).toHaveAccessibleDescription(
      'Held by codex: the task is freed, and they are told.',
    )
    await fitsWindow(page, dialog)
    await page.screenshot(shot(info.outputPath(`dialogs-${width}-defer-date.png`)))
    await press.click()
    await expect
      .poll(() => sent)
      .toEqual([{ ...knowingly, until: '2099-01-02', reason: 'After the release', then: 'work' }])
    await expect(dialog).toBeHidden()
    await expectPutOff(drawer, {
      until: 'Put off until January 2, 2099',
      then: 'then back to work',
      reason: 'After the release',
    })
  })
}

for (const width of [1280, 620, 390]) {
  test(`a task is put off until new comments or a day, whichever first, at ${width}px`, async ({
    page,
  }, info) => {
    const waits = { until_comments: 3, then: 'ask', comes_back: 'question' }
    const { dialog, drawer, sent } = await puttingOff(page, width, waits)
    await dialog.getByLabel('Until a day').fill('2099-01-02')
    const before = await untilFields(dialog, UNTIL_WORDS.en)
    await dialog.getByLabel('New comments').fill('3')
    await eitherUnderTheCount(dialog, UNTIL_WORDS.en, before)
    await dialog.getByLabel('Why it waits').fill('After the release')
    await dialog.getByRole('radio', { name: 'Ask me' }).click()
    await fitsWindow(page, dialog)
    await page.screenshot(shot(info.outputPath(`dialogs-${width}-defer-comments.png`)))
    await dialog.locator('button[type="submit"]').click()
    await expect
      .poll(() => sent.map((body) => [body.until, body.then]))
      .toEqual([['2099-01-02 or 3 comments', 'ask']])
    await expectPutOff(drawer, {
      until: 'Put off until January 2, 2099 or until 3 new comments, whichever comes first',
      then: 'then you are asked',
      reason: 'After the release',
    })
  })
}

test('a task is put off until a card of its space closes', async ({ page }, info) => {
  const { dialog, sent } = await puttingOff(page, 1280)
  await page.route('**/api/modules/planning/search?*', (route) =>
    route.fulfill({
      json: {
        interface_version: 'valkama-planning-search',
        query: 'api',
        limit: 50,
        has_more: false,
        items: [
          {
            target: { space_ref: spaceRef, reference: 'MAIN-41', writable: true },
            item: {
              work_item_id: '00000000-0000-4000-8000-000000000241',
              planning_space_id: workItem.planning_space_id,
              reference: 'MAIN-41',
              title: 'API contract',
              state: { name: 'Dev' },
              open: true,
              container_state: null,
              claim_ref: '',
            },
          },
        ],
        coverage: [{ space_ref: spaceRef, status: 'searched', reason: null }],
      },
    }),
  )
  await dialog.getByRole('combobox', { name: 'Until a task closes' }).fill('api')
  await page.getByRole('option', { name: 'MAIN-41 API contract' }).click()
  await dialog.getByLabel('Why it waits').fill('Waits on the contract')
  await page.screenshot(shot(info.outputPath('dialogs-1280-defer-card.png')))
  await dialog.locator('button[type="submit"]').click()
  await expect
    .poll(() => sent)
    .toEqual([{ ...knowingly, until: 'MAIN-41', reason: 'Waits on the contract', then: 'work' }])
})

const cancelViewports = [
  [1280, 720],
  [620, 844],
  [390, 844],
] as const
const inProgressGoal = { space: closingSpace, card: goalCard('in_progress') }
for (const [width, height] of cancelViewports) {
  test(`a goal's cancel shows what closes, and asks again when that changed, at ${width}px`, async ({
    page,
  }, info) => {
    const drawer = await openCard(page, width, inProgressGoal, height)
    await page.route('**/api/planning/work-item/cancel-preview?*', (route) =>
      route.fulfill({ json: FIRST_LIST }),
    )
    const sent = await writes(page, '/api/planning/work-item/apply', (index) =>
      index === 0 ? { status: 409, json: CHANGED_LIST } : {},
    )
    const menu = await openStateMenu(page, drawer)
    const moves = ['In progress', 'Start only on my word', 'Put off', 'Cancel']
    await expect(menu.getByRole('option')).toHaveText(moves)
    await page.getByRole('option', { name: 'Cancel' }).click()

    const dialog = page.getByRole('dialog', { name: 'Cancel goal' })
    const press = dialog.locator('button[type="submit"]')
    const rows = dialog.locator('[data-reference]')
    await expect(rows).toHaveCount(13)
    await expect(rows.first()).toContainText('held by worker-a')
    await expect(rows.last()).toContainText('waits on MAIN-272')
    await expect(dialog.getByText('Dependent tasks: 1')).toBeInViewport({ ratio: 1 })
    await expect(press).toHaveAccessibleDescription('Dependent tasks: 1')
    await expect(press).toHaveText('Cancel 12 tasks')
    await expect(press).toBeInViewport()
    expect(sent).toEqual([])
    await fitsWindow(page, dialog)
    await page.screenshot(shot(info.outputPath(`dialogs-${width}-cancel-goal-list.png`)))

    await dialog.getByLabel('Reason').fill('The plan changed')
    await expect(dialog.getByText('Dependent tasks: 1')).toBeInViewport({ ratio: 1 })
    await press.click()
    const warning = dialog.getByRole('alert').filter({ hasText: 'The list changed' })
    await expect(warning).toBeFocused()
    await expect(warning).toBeInViewport()
    await page.keyboard.press('Enter')
    await expect(dialog.locator('[data-change="changed"][data-reference="MAIN-272"]')).toHaveCount(
      1,
    )
    await expect(dialog.locator('[data-change="new"][data-reference="MAIN-274"]')).toHaveCount(1)
    await expect(dialog.locator('[data-change]')).toHaveCount(2)
    await expect(press).toHaveText('Cancel 13 tasks')
    await expect(press).toBeInViewport()
    await fitsWindow(page, dialog)
    await page.screenshot(shot(info.outputPath(`dialogs-${width}-cancel-goal-changed.png`)))

    await press.click()
    await expect(dialog).toBeHidden()
    expect(sent.map((body) => body.transition)).toEqual([
      { state: 'dropped', reason: 'The plan changed', cancels: FIRST_LIST.list_token },
      { state: 'dropped', reason: 'The plan changed', cancels: CHANGED_LIST.error.list_token },
    ])
    expect(sent[1]).toMatchObject({ summary: { why: 'The plan changed' } })
  })
}

for (const width of [1280, 620, 390]) {
  test(`a goal awaiting confirmation is confirmed against its conditions at ${width}px`, async ({
    page,
  }, info) => {
    const drawer = await openCard(page, width, { space: closingSpace, card: conditionsGoal })
    const sent = await writes(page, '/api/planning/work-item/apply')
    await drawer.locator('[data-closing="confirm"]').click()

    const dialog = page.getByRole('dialog', { name: 'Confirm close' })
    const press = dialog.locator('button[type="submit"]')
    await expect(dialog.locator('.confirm-closed-row')).toHaveText([
      'MAIN-270Cancelled · Reason: Not needed: the tray covers it',
      'MAIN-271Moved out',
    ])
    await expect(press).toBeDisabled()
    await dialog.getByRole('checkbox', { name: CONDITIONS[1].text }).click()
    await expect(press).toBeEnabled()
    await fitsWindow(page, dialog)
    // Each box stands on its condition's first line, as the card's checklist box does.
    const offsets = await stepBoxOffsets(dialog)
    expect(offsets).toHaveLength(CONDITIONS.length)
    for (const offset of offsets) expect(offset).toBeLessThanOrEqual(1)
    await page.screenshot(shot(info.outputPath(`dialogs-${width}-confirm-close-conditions.png`)))
    await press.click()
    await expect(dialog).toBeHidden()
    expect(sent).toEqual([
      {
        ...confirmed,
        checklist_ticks: [CONDITIONS[1], CONDITIONS[2]].map(({ id }) => ({
          item_id: id,
          done: true,
        })),
        summary: {
          done: 'Confirmed by the owner: all work under it is closed.',
        },
        transition: { state: 'done' },
      },
    ])
  })
}

for (const width of [1280, 620, 390]) {
  test(`a goal whose work reopened while it was confirmed says so and reads again at ${width}px`, async ({
    page,
  }, info) => {
    // The server's refusal once a task opened under the goal: it is at work again.
    const reads = [descriptionGoal, goalCard('in_progress')]
    const card = (read: Record<string, unknown>) => reads[0](read)
    const drawer = await openCard(page, width, { space: closingSpace, card })
    const sent = await writes(page, '/api/planning/work-item/apply', () => {
      reads.splice(0, 1)
      return { status: 409, json: CHILDREN_OPEN }
    })
    await drawer.locator('[data-closing="confirm"]').click()
    const dialog = page.getByRole('dialog', { name: 'Confirm close' })
    await dialog.locator('button[type="submit"]').click()
    await expect(dialog.locator('[data-part="reopened"]')).toHaveText(
      'The goal is at work again, work opened under it: MAIN-275. There is nothing to confirm.',
    )
    await expect(dialog.locator('[data-part="description"]')).toHaveCount(0)
    // A reference is never broken at its hyphen, whatever the width: it stands on one line.
    const opened = dialog.locator('[data-opened="MAIN-275"]')
    await expect(opened).toHaveCount(1)
    expect(await opened.evaluate((span) => span.getClientRects().length)).toBe(1)
    // No press offers a write: the frame's own close and the one press both only close it.
    const presses = dialog.getByRole('button')
    await expect(presses).toHaveCount(2)
    for (const press of await presses.all()) await expect(press).toHaveAccessibleName('Close')
    await fitsWindow(page, dialog)
    await page.screenshot(shot(info.outputPath(`dialogs-${width}-confirm-close-reopened.png`)))
    await dialog.locator('button[type="submit"]').click()
    await expect(dialog).toBeHidden()
    // The card reads the goal again and says what it derives now, with nothing to confirm.
    await expect(drawer.locator('.card-facts .card-state').first()).toHaveText('In progress')
    await expect(drawer.locator('[data-closing="confirm"]')).toHaveCount(0)
    expect(sent).toHaveLength(1)
  })
}

for (const width of [1280, 390]) {
  test(`a goal without conditions is confirmed against its description at ${width}px`, async ({
    page,
  }, info) => {
    const drawer = await openCard(page, width, { space: closingSpace, card: descriptionGoal })
    const sent = await writes(page, '/api/planning/work-item/apply')
    await drawer.locator('[data-closing="confirm"]').click()
    const dialog = page.getByRole('dialog', { name: 'Confirm close' })
    await expect(dialog.locator('[data-part="description"]')).toContainText(
      'No conditions: it is checked against its description',
    )
    await expect(dialog.locator('[data-part="description"]')).toContainText(
      'Every channel delivers the same alert once.',
    )
    await fitsWindow(page, dialog)
    await page.screenshot(shot(info.outputPath(`dialogs-${width}-confirm-close-none.png`)))
    await dialog.locator('button[type="submit"]').click()
    await expect.poll(() => sent.length).toBe(1)
    expect(sent[0]).not.toHaveProperty('checklist_ticks')
    expect(sent[0]).toMatchObject({ transition: { state: 'done' } })
  })

  test(`a step its former holder marked is confirmed beside its mark at ${width}px`, async ({
    page,
  }, info) => {
    const drawer = await openCard(page, width, { card: markedCard })
    const ticks: Sent[] = []
    await page.route('**/api/planning/work-item/checklist/tick', async (route) => {
      ticks.push(route.request().postDataJSON() as Sent)
      await route.abort()
    })
    const row = drawer.locator('.step-row').filter({ hasText: CONDITIONS[2].text })
    await expect(row.locator('[data-mark="by-previous-holder"]')).toBeVisible()
    const confirm = row.getByRole('button', { name: `Confirm the condition ${CONDITIONS[2].text}` })
    await fitsWindow(page, confirm)
    // The holder's line never wraps: what stands in it must leave the holder's name its room.
    const holder = row.locator('.step-holder')
    expect(
      await holder.evaluate((line) => line.scrollWidth - line.clientWidth),
    ).toBeLessThanOrEqual(1)
    await row.screenshot(shot(info.outputPath(`confirm-${width}-mark.png`)))
    await confirm.click()
    await expect
      .poll(() => ticks)
      .toEqual([{ ...confirmed, item_id: CONDITIONS[2].id, done: true }])
  })
}
