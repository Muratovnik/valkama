/**
 * The window «Новая задача» at the widths it is drawn at: a desktop's, a narrow window's and
 * a phone's, a phone's in both languages.
 *
 * Its parent is chosen from every goal and stage of the space, at any depth: a stage five
 * levels down is found by its title, with the path above it in its note, and is sent as the
 * parent; another space's goal is not offered. A space with no goal or stage offers «Без
 * цели» alone. A write the server did not answer keeps everything typed and says, below the
 * fields and in the window's own words, that the outcome is unknown, never `HTTP 503`.
 * In a window too short for the form, no control the keyboard reaches then stands under that
 * reason, which stays over the buttons (DESIGN.md, «Dialogs and drawers»).
 *
 * A goal chosen with a parent is named «Этап» and sent as a goal, which the server makes a
 * stage. The project starts on the space's default and is sent only when another is chosen; a
 * goal or stage names none, and the field says «Любой проект» and takes no choice. «В
 * „Backlog“», the workflow's one triage state, leaves the new card there.
 *
 * Served `served/graphSpaceFrames.ts`, with a second project bound to the space.
 */
import assert from 'node:assert/strict'

import { expect } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { bodyOverflows, walkFocus } from './dialogFocus.ts'
import { heldWrites, refusalSaid, refuse } from './heldWrite.ts'
import { spaceScope, workItem } from './planningFixtures.ts'
import { ITEMS, spaceFramesRead } from './served/graphSpaceFrames.ts'
import { spaceAnswer } from './servedAnswers.ts'
import { test } from './test.ts'
import { cardTabClose, visibleCard } from './workspacePage.ts'

const BOARD = serializePlatformRoute({ module_id: 'planning', scope: spaceScope })
const DEEPEST = 'MAIN-1005 · Stage 1005'
const PATH = 'MAIN-1001 › MAIN-1002 › MAIN-1003 › MAIN-1004'

/** What the window is called and says, in each language. */
const WORDS = {
  'ru-RU': {
    open: 'Новая задача',
    create: 'Создать',
    dialog: 'Новая задача',
    newGoal: 'Новая цель',
    newStage: 'Новый этап',
    title: 'Название',
    description: 'Описание',
    kind: 'Тип',
    goal: 'Цель',
    stage: 'Этап',
    project: 'Проект',
    anyProject: 'Любой проект',
    triage: 'В «Backlog»',
    parent: 'Родитель',
    noGoal: 'Без цели',
    noMatch: 'Такого родителя нет',
    progress: 'В работе',
    noAnswer:
      'Результат неизвестен. Введённое сохранено. Проверьте, вступило ли изменение в силу, прежде чем отправлять снова.',
  },
  'en-US': {
    open: 'New task',
    create: 'Create',
    dialog: 'New task',
    newGoal: 'New goal',
    newStage: 'New stage',
    title: 'Title',
    description: 'Description',
    kind: 'Kind',
    goal: 'Goal',
    stage: 'Stage',
    project: 'Project',
    anyProject: 'Any project',
    triage: 'Into “Backlog”',
    parent: 'Parent',
    noGoal: 'No goal',
    noMatch: 'No parent matches',
    progress: 'In progress',
    noAnswer:
      'The result is unknown. Your entries are still here. Check whether the change took effect before trying again.',
  },
} as const

type Locale = keyof typeof WORDS

/** A second project bound to the space, after its default one. */
const TOOLS = { project_id: 'tools', display_name: 'Tools', root: 'C:/tools', default: false }

/** Choose `name` in the window's field `label` that offers a fixed list. */
async function choose(page: Page, dialog: Locator, label: string, name: string) {
  await dialog.getByRole('combobox', { name: label, exact: true }).click()
  await page.getByRole('option', { name, exact: true }).click()
}

/** The board over `items`, its create answered by `answer`, and the window opened on it. */
async function openWindow(
  page: Page,
  width: number,
  locale: Locale,
  {
    items = ITEMS,
    answer = 200,
    height = width > 600 ? 900 : 844,
  }: { answer?: number; height?: number; items?: readonly object[] } = {},
) {
  await page.setViewportSize({ width, height })
  await installBackend(page)
  await page.route('**/api/planning?*', (route) =>
    route.fulfill(
      spaceAnswer(new URL(route.request().url()).searchParams, (model) => ({
        ...spaceFramesRead(items),
        planning_space: {
          ...model.planning_space,
          projects: [...model.planning_space.projects, TOOLS],
        },
      })),
    ),
  )
  const sent: Record<string, unknown>[] = []
  await page.route('**/api/planning/work-items', (route) => {
    sent.push(route.request().postDataJSON() as Record<string, unknown>)
    return answer === 200
      ? route.fulfill({ json: workItem })
      : route.fulfill({ status: answer, body: '' })
  })
  await page.goto(BOARD)
  const words = WORDS[locale]
  await page.getByRole('button', { name: words.open, exact: true }).first().click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toHaveAccessibleName(words.dialog)
  await expect(dialog).toHaveCSS('transform', 'none')
  return { dialog, sent, words }
}

async function shoot(page: Page, info: TestInfo, name: string) {
  await page.screenshot({ path: info.outputPath(`${name}.png`) })
}

for (const { width, locale } of [
  { width: 1280, locale: 'ru-RU' },
  { width: 620, locale: 'ru-RU' },
  { width: 390, locale: 'ru-RU' },
  { width: 390, locale: 'en-US' },
] as const) {
  test.describe(`at ${width}px in ${locale}`, () => {
    test.use({ locale })

    test('finds a stage five levels down and sends it as the parent', async ({ page }, info) => {
      const { dialog, sent, words } = await openWindow(page, width, locale)
      await dialog.getByRole('textbox', { name: words.title }).fill('Rehearse the restore')
      const parent = dialog.getByRole('combobox', { name: words.parent, exact: true })
      await expect(parent).toHaveValue(words.noGoal)
      const list = page.getByRole('listbox', { name: words.parent })

      // Another space's goal holds work only in its own space.
      await parent.click()
      await page.keyboard.type('ALPHA')
      await expect(list.getByRole('option')).toHaveCount(0)
      await expect(page.getByText(words.noMatch)).toBeVisible()

      await parent.fill('Stage 1005')
      await expect(list.getByRole('option')).toHaveText([`${DEEPEST}${PATH} · ${words.progress}`])
      // The option stands whole in the list, which stands within the window's width.
      const [listBox, windowBox] = await Promise.all([list.boundingBox(), dialog.boundingBox()])
      expect(listBox && windowBox && listBox.x + listBox.width).toBeLessThanOrEqual(
        (windowBox?.x ?? 0) + (windowBox?.width ?? 0) + 0.5,
      )
      await shoot(page, info, `new-work-${width}-parent-search-${locale}`)

      await page.keyboard.press('Enter')
      await expect(parent).toHaveValue(DEEPEST)
      await dialog.getByRole('button', { name: words.create, exact: true }).click()
      await expect(dialog).toHaveCount(0)
      expect(sent).toEqual([
        expect.objectContaining({ title: 'Rehearse the restore', parent: 'MAIN-1005' }),
      ])
    })

    test('names a goal with a parent «Этап», names no project for it, and leaves it unsorted', async ({
      page,
    }, info) => {
      const { dialog, sent, words } = await openWindow(page, width, locale)
      await dialog.getByRole('textbox', { name: words.title }).fill('Rehearse the restore')
      const kind = dialog.getByRole('combobox', { name: words.kind, exact: true })
      const project = dialog.getByRole('combobox', { name: words.project, exact: true })
      await expect(project).toHaveText('Example Project')
      await choose(page, dialog, words.kind, words.goal)
      await expect(kind).toHaveText(words.goal)
      await expect(dialog).toHaveAccessibleName(words.newGoal)
      await expect(project).toHaveText(words.anyProject)
      await expect(project).toBeDisabled()
      await expect(project).toHaveAccessibleDescription(/./u)
      await shoot(page, info, `new-work-${width}-goal-${locale}`)

      const parent = dialog.getByRole('combobox', { name: words.parent, exact: true })
      await parent.click()
      await page.keyboard.type('Stage 1005')
      await page.keyboard.press('Enter')
      await expect(kind).toHaveText(words.stage)
      await expect(dialog).toHaveAccessibleName(words.newStage)
      const unsorted = dialog.getByRole('switch', { name: words.triage })
      await expect(unsorted).toHaveAttribute('aria-checked', 'false')
      await unsorted.click()
      await expect(unsorted).toHaveAttribute('aria-checked', 'true')
      // Every field stands inside the window, side by side only where two fit.
      const windowBox = await dialog.boundingBox()
      for (const field of [kind, project, parent, unsorted]) {
        const box = await field.boundingBox()
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(
          (windowBox?.x ?? 0) + (windowBox?.width ?? 0) + 0.5,
        )
      }
      await shoot(page, info, `new-work-${width}-stage-${locale}`)

      await dialog.getByRole('button', { name: words.create, exact: true }).click()
      await expect(dialog).toHaveCount(0)
      expect(sent).toHaveLength(1)
      expect(sent[0]).toMatchObject({ kind: 'goal', parent: 'MAIN-1005', state: 'backlog' })
      expect(sent[0]).not.toHaveProperty('projects')
    })

    test('sends a task’s project only where another than the default is chosen', async ({
      page,
    }, info) => {
      const { dialog, sent, words } = await openWindow(page, width, locale)
      await dialog.getByRole('textbox', { name: words.title }).fill('Rehearse the restore')
      await dialog.getByRole('combobox', { name: words.project, exact: true }).click()
      await expect(page.getByRole('option')).toHaveText(['Example Project', 'Tools'])
      await shoot(page, info, `new-work-${width}-project-${locale}`)
      await page.getByRole('option', { name: 'Tools', exact: true }).click()
      await dialog.getByRole('button', { name: words.create, exact: true }).click()
      await expect(dialog).toHaveCount(0)
      expect(sent).toEqual([expect.objectContaining({ kind: 'task', projects: ['tools'] })])
      expect(sent[0]).not.toHaveProperty('state')
    })

    test('offers «Без цели» alone where the space has no goal or stage', async ({ page }) => {
      const tasks = ITEMS.filter((item) => item.kind === 'task').map((item) => ({
        ...item,
        parent_id: null,
      }))
      const { dialog, words } = await openWindow(page, width, locale, { items: tasks })
      const parent = dialog.getByRole('combobox', { name: words.parent, exact: true })
      await parent.click()
      await expect(
        page.getByRole('listbox', { name: words.parent }).getByRole('option'),
      ).toHaveText([words.noGoal])
    })

    test('keeps what was typed when the server does not answer, and says so', async ({
      page,
    }, info) => {
      const { dialog, sent, words } = await openWindow(page, width, locale, { answer: 503 })
      const title = dialog.getByRole('textbox', { name: words.title })
      await title.fill('Rehearse the restore')
      const parent = dialog.getByRole('combobox', { name: words.parent, exact: true })
      await parent.click()
      await page.keyboard.type('Stage 1005')
      await page.keyboard.press('Enter')
      await dialog
        .getByRole('textbox', { name: words.description, exact: true })
        .fill('Steps in the runbook.')
      await dialog.getByRole('button', { name: words.create, exact: true }).click()

      const reason = dialog.getByRole('alert')
      await expect(reason).toHaveText(words.noAnswer)
      await expect(reason).not.toContainText('HTTP')
      expect(sent).toHaveLength(1)
      await expect(title).toHaveValue('Rehearse the restore')
      await expect(parent).toHaveValue(DEEPEST)
      await expect(
        dialog.getByRole('textbox', { name: words.description, exact: true }),
      ).toHaveValue('Steps in the runbook.')
      // The reason stands below the fields, inside the window, whole.
      const [reasonBox, windowBox] = await Promise.all([reason.boundingBox(), dialog.boundingBox()])
      expect(reasonBox).not.toBeNull()
      expect((reasonBox?.x ?? 0) + (reasonBox?.width ?? 0)).toBeLessThanOrEqual(
        (windowBox?.x ?? 0) + (windowBox?.width ?? 0) + 0.5,
      )
      expect(await reason.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
      await shoot(page, info, `new-work-${width}-write-failed-${locale}`)
    })

    test('no control the keyboard reaches stands under the reason in a short window', async ({
      page,
    }) => {
      const { dialog, words } = await openWindow(page, width, locale, { answer: 503, height: 480 })
      const title = dialog.getByRole('textbox', { name: words.title })
      await title.fill('Rehearse the restore')
      await dialog.getByRole('button', { name: words.create, exact: true }).click()
      await expect(dialog.getByRole('alert')).toHaveText(words.noAnswer)
      // The form is longer than the window, so the reason over the buttons stands over some of it.
      expect(await bodyOverflows(dialog)).toBe(true)
      // From the title through every field of the form, to the foot.
      const ahead = await walkFocus(page, dialog, title)
      expect(ahead.length, JSON.stringify(ahead)).toBeGreaterThanOrEqual(5)
      expect(ahead.filter((stop) => stop.covered > 0)).toEqual([])
    })
  })
}

test('a pending create keeps the same draft through every way of dismissing the dialog', async ({
  page,
}) => {
  const { dialog, words } = await openWindow(page, 1280, 'en-US')
  const write = await heldWrites(page, '/api/planning/work-items', (route) =>
    route.fulfill({ json: workItem }),
  )
  const title = dialog.getByRole('textbox', { name: words.title, exact: true })
  const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true })
  const create = dialog.getByRole('button', { name: words.create, exact: true })
  await expect(title).toBeFocused()
  await expect(cancel).toHaveCount(2)
  await expect(cancel.first()).toBeEnabled()
  await expect(cancel.last()).toBeEnabled()
  await title.fill('First draft')
  await create.click()

  await expect(
    dialog.getByRole('status').filter({ hasText: 'Waiting for confirmation…' }),
  ).toBeVisible()
  await expect(create).toBeDisabled()
  await expect(cancel.first()).toBeDisabled()
  await expect(cancel.last()).toBeDisabled()
  await expect(title).toBeDisabled()
  await expect(dialog.getByRole('combobox', { name: words.kind, exact: true })).toBeDisabled()
  await expect(dialog.getByRole('combobox', { name: 'Priority', exact: true })).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await page.locator('[data-overlay-scrim]').click({ position: { x: 4, y: 4 } })
  await expect(title).toHaveValue('First draft')
  await expect.poll(() => write.sent.length).toBe(1)

  write.release()
  await expect(dialog).toHaveCount(0)
  const created = visibleCard(page)
  await expect(created.locator('.head-reference')).toHaveText(workItem.reference)
  await cardTabClose(page).click()
  await expect(page.locator('[data-workspace-card]')).toHaveCount(0)
  await page.getByRole('button', { name: words.open, exact: true }).first().click()
  await expect(title).toBeFocused()
  await expect(title).toHaveValue('')
  expect(write.sent).toHaveLength(1)
})

async function checkMissing(page: Page, dialog: Locator, original: unknown[]) {
  const lookup = await heldWrites(page, '/api/planning/work-items', (route) =>
    route.fulfill({
      status: 404,
      json: { error: { code: 'intent_missing', message: 'No record.' } },
    }),
  )
  lookup.release()
  await dialog.getByRole('button', { name: 'Check submission' }).click()
  await expect(dialog.getByRole('alert')).toContainText('The server found no record')
  expect(lookup.sent).toEqual([{ author: 'user', check_intent: original[0] }])
}

test('a dropped answer keeps the draft and asks for a check before another write', async ({
  page,
}) => {
  const { dialog, words } = await openWindow(page, 720, 'en-US')
  const write = await heldWrites(page, '/api/planning/work-items', (route) => route.abort())
  const title = dialog.getByRole('textbox', { name: words.title, exact: true })
  const create = dialog.getByRole('button', { name: words.create, exact: true })
  const description = dialog.getByRole('textbox', { name: 'Description', exact: true })
  await title.fill('Check whether this was filed')
  await description.fill('Keep this draft.')
  await create.click()
  await expect.poll(() => write.sent.length).toBe(1)
  write.release()

  await expect(dialog.getByRole('alert')).toHaveText(words.noAnswer)
  await expect(create).toBeDisabled()
  await expect(title).toHaveValue('Check whether this was filed')
  await expect(description).toHaveValue('Keep this draft.')
  await description.press('Control+Enter')
  expect(write.sent).toHaveLength(1)

  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await page.getByRole('button', { name: words.open, exact: true }).first().click()
  await expect(title).toHaveValue('Check whether this was filed')
  await expect(create).toBeDisabled()
  await checkMissing(page, dialog, write.sent)

  await expect(create).toBeEnabled()
  expect(write.sent).toHaveLength(1)

  const retry = await heldWrites(page, '/api/planning/work-items', refuse)
  retry.release()
  await create.click()
  await expect(dialog.getByRole('alert')).toHaveText(
    'The work was not created: The service refused this action',
  )
  await expect(refusalSaid(dialog)).toBeVisible()
  expect(retry.sent).toHaveLength(1)
  expect(write.sent[0]).toMatchObject({ intent_id: expect.any(String) })
  expect(retry.sent).toEqual(write.sent)
  await expect(create).toBeEnabled()
  await expect(title).toHaveValue('Check whether this was filed')

  const changed = await heldWrites(page, '/api/planning/work-items', (route) =>
    route.fulfill({ status: 409, json: { error: { code: 'intent_changed', message: 'Moved' } } }),
  )
  changed.release()
  await create.click()
  await expect(dialog.getByRole('alert')).toContainText('Saved earlier')
  expect(changed.sent).toEqual(write.sent)
  await expect(description).toHaveValue('Keep this draft.')
})

test('a saved first submission and an edited retry keep their own outcomes', async ({ page }) => {
  const { dialog, words } = await openWindow(page, 390, 'en-US')
  const first = await heldWrites(page, '/api/planning/work-items', (route) => route.abort())
  first.release()
  const title = dialog.getByRole('textbox', { name: words.title, exact: true })
  const description = dialog.getByRole('textbox', { name: 'Description', exact: true })
  await title.fill('Initial request')
  await description.fill('First version')
  await description.press('Control+Enter')
  await expect(dialog.getByRole('alert')).toHaveText(words.noAnswer)
  await description.fill('Additional steps')
  await checkMissing(page, dialog, first.sent)
  const retry = await heldWrites(page, '/api/planning/work-items', (route) =>
    route.fulfill({
      status: 400,
      json: { error: { code: 'invalid_request', message: '[intent_saved] Earlier write saved' } },
    }),
  )
  retry.release()
  await description.press('Control+Enter')
  await expect(dialog.getByRole('alert')).toContainText('An earlier version was saved')
  await expect(description).toHaveValue('Additional steps')
  await expect(title).toHaveValue('Initial request')
  const [submitted] = first.sent
  assert.ok(submitted && typeof submitted === 'object', 'Missing first submission')
  expect(retry.sent).toEqual([{ ...submitted, description: 'Additional steps' }])
})
