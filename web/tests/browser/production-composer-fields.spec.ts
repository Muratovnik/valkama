/**
 * The new-task dialog chooses its goal and its labels by searching what the space has.
 *
 * Through the real dialog over the board's own read: a goal found by a word of its
 * title, one label the space already uses and one typed new, and what the create call
 * then sent. The lists stand under their fields, as wide as they are, at a desktop's width and
 * at a phone's, where each field takes the dialog's whole width rather than half of it.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { boardState } from '../fixtures/board.ts'
import { installBackend } from './backend.ts'
import { identity, planningReadModel, spaceScope, workItem } from './planningFixtures.ts'
import { test } from './test.ts'

const BOARD = serializePlatformRoute({ module_id: 'planning', scope: spaceScope })
/** As long as a real goal's: at a half-width field's 172px it took six lines. */
const GOAL_TITLE = 'Parser rework: one grammar for tables, front matter, footnotes and fenced code'

/** Where a box stands; a box with none is a failure of its own. */
async function measured(box: Locator) {
  const bounds = await box.boundingBox()
  expect(bounds).not.toBeNull()
  return bounds ?? { x: 0, y: 0, width: 0, height: 0 }
}

/** The space as the board reads it, with a goal and a label more. */
async function openComposer(page: Page, width: number, height = 900, withReady = false) {
  await page.setViewportSize({ width, height })
  await installBackend(page, {
    space: (model) => {
      const items = model.work_items as Record<string, unknown>[]
      const goal = {
        ...items[0],
        work_item_id: identity(12),
        reference: 'MAIN-12',
        number: 12,
        title: GOAL_TITLE,
        kind: 'goal',
        claim_ref: '',
        claim_state: null,
        labels: ['backend'],
      }
      const workflow = planningReadModel.workflow
      const ready = { ...boardState('todo'), state_id: identity(903), position: 3 }
      return {
        ...model,
        workflow: withReady ? { ...workflow, states: [...workflow.states, ready] } : workflow,
        work_items: [...items, goal],
      }
    },
  })
  const sent: Record<string, unknown>[] = []
  await page.route('**/api/planning/work-items', (route) => {
    sent.push(route.request().postDataJSON() as Record<string, unknown>)
    return route.fulfill({ json: workItem })
  })
  await page.goto(BOARD)
  await page.getByRole('button', { name: 'New task' }).click()
  const dialog = page.getByRole('dialog', { name: 'New task' })
  await expect(dialog).toHaveCSS('transform', 'none')
  return { dialog, sent }
}

test('an item is created with a goal found by search, a label the space has and a new one', async ({
  page,
}) => {
  const { dialog, sent } = await openComposer(page, 1280)
  await expect(dialog.getByText('Will be created in MAIN, in “Backlog”.')).toBeVisible()
  await expect(dialog.getByRole('switch')).toHaveCount(0)
  await dialog.getByRole('textbox', { name: 'Title' }).fill('Ship the parser')

  const goal = dialog.getByRole('combobox', { name: 'Parent', exact: true })
  await expect(goal).toHaveValue('No goal')
  await goal.click()
  await page.keyboard.type('rework')
  const list = page.getByRole('listbox', { name: 'Parent' })
  await expect(list.getByRole('option')).toHaveText([`MAIN-12 · ${GOAL_TITLE}In progress`])
  await page.keyboard.press('Enter')
  await expect(list).toHaveCount(0)
  await expect(goal).toHaveValue(`MAIN-12 · ${GOAL_TITLE}`)

  const labels = dialog.getByRole('combobox', { name: 'Labels', exact: true })
  await labels.click()
  const offered = page.getByRole('listbox', { name: 'Labels' }).getByRole('option')
  await expect(offered).toHaveText(['backend', 'phase-1', 'platform'])
  await page.keyboard.type('plat')
  await expect(offered).toHaveText(['platform', 'Add “plat”'])
  await page.keyboard.press('Enter')
  const labelAtLimit = `${'w'.repeat(63)}🍵`
  await page.keyboard.insertText(`${labelAtLimit}x`)
  await expect(labels).toHaveValue(`${labelAtLimit}x`)
  await expect(labels).toHaveAccessibleDescription(/64 characters/u)
  await expect(offered).toHaveCount(0)
  await page.keyboard.press('Enter')
  expect(sent).toHaveLength(0)
  await page.keyboard.press('Backspace')
  await expect(offered).toHaveText([`Add “${labelAtLimit}”`])
  await page.keyboard.press('Enter')
  await expect(labels).toHaveValue('')
  for (const label of ['platform', labelAtLimit])
    await expect(dialog.getByRole('button', { name: `Remove label ${label}` })).toBeVisible()

  // Escape closes the list and leaves the dialog and what it holds.
  await page.keyboard.press('Escape')
  await expect(offered).toHaveCount(0)
  await expect(dialog).toBeVisible()

  const conditions = dialog.getByRole('textbox', { name: 'Conditions', exact: true })
  await conditions.fill('- [ ] It opens\n\n- It closes')
  await expect(conditions).toHaveAccessibleDescription('Will add 2 conditions.')

  await dialog.getByRole('button', { name: 'Create', exact: true }).click()
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0]).not.toHaveProperty('state')
  expect(sent[0]).toMatchObject({
    title: 'Ship the parser',
    labels: ['platform', labelAtLimit],
    parent: 'MAIN-12',
    checklist: ['It opens', 'It closes'],
  })
})

for (const lines of [3, 8])
  test(`what ${lines} conditions make is said in sight under them at 1440 × 900`, async ({
    page,
  }) => {
    const { dialog } = await openComposer(page, 1440)
    const conditions = dialog.getByRole('textbox', { name: 'Conditions', exact: true })
    const hint = dialog.getByText(`Will add ${lines} conditions.`)
    /** Whether the hint itself is what a point in its middle shows, and nothing over it. */
    const inSight = () =>
      hint.evaluate((words) => {
        const { height, left, top } = words.getBoundingClientRect()
        const shown = [top + 2, top + height - 2].map((y) => document.elementFromPoint(left + 4, y))
        return shown.every((element) => element === words)
      })
    // With no title yet, the form's own note stands over the foot.
    await conditions.click()
    for (let line = 1; line < lines; line += 1) await page.keyboard.type(`Step ${line}\n`)
    await page.keyboard.type('Last')
    await expect(hint).toBeVisible()
    await expect(dialog.getByText('Enter a title to create it.')).toBeVisible()
    await expect.poll(inSight).toBe(true)
    await dialog.getByRole('textbox', { name: 'Title' }).fill('Ship the parser')
    await expect(dialog.getByText('Enter a title to create it.')).toBeHidden()
    await conditions.focus()
    await expect.poll(inSight).toBe(true)
  })

test('a title and a description of the allowed length are created whole, and longer ones wait whole in their fields', async ({
  page,
}) => {
  // As long as the service takes them in characters, and one UTF-16 unit longer than that.
  const title = `🍵${'t'.repeat(198)}Я`
  const description = `🍵${'x'.repeat(19_998)}Я`
  const { dialog, sent } = await openComposer(page, 1280)
  const create = dialog.getByRole('button', { name: 'Create', exact: true })
  for (const [name, allowed, reason] of [
    ['Title', title, 'Shorten the text to 200 characters.'],
    ['Description', description, 'Shorten the text to 20000 characters.'],
  ] as const) {
    const field = dialog.getByRole('textbox', { name, exact: true })
    await field.click()
    await page.keyboard.insertText(`${allowed}!`)
    await expect(field).toHaveValue(`${allowed}!`)
    await expect(field).toHaveAccessibleDescription(reason)
    await expect(dialog.getByText(reason, { exact: true })).toBeInViewport()
    await expect(create).toBeDisabled()
    await page.keyboard.press('Backspace')
    await expect(field).toHaveValue(allowed)
    await expect(dialog.getByText(reason, { exact: true })).toHaveCount(0)
    await expect(create).toBeEnabled()
  }
  await create.click()
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0]).toMatchObject({ title, description })
})

/**
 * How far the letters of the word `button` shows reach past what cuts it, up and down. The word's
 * box is trimmed to its capitals and its baseline, so the letters' own reach is measured.
 */
function lettersCut(button: Locator) {
  return button.locator('.facet-word').evaluate((word) => {
    const pen = document.createElement('canvas').getContext('2d')
    if (!pen) throw new Error('no canvas to measure letters with')
    pen.font = getComputedStyle(word).font
    const ink = pen.measureText(word.textContent.trim())
    const baseline = word.getBoundingClientRect().bottom
    const top = baseline - ink.actualBoundingBoxAscent
    const bottom = baseline + ink.actualBoundingBoxDescent
    let cut = 0
    for (let box: Element | null = word; box; box = box.parentElement) {
      const { overflowClipMargin, overflowY } = getComputedStyle(box)
      if (overflowY !== 'visible') {
        const room = box.getBoundingClientRect()
        // A cut by `clip` may stand a step outside the box.
        const outside = overflowY === 'clip' ? Number.parseFloat(overflowClipMargin) || 0 : 0
        cut = Math.max(cut, room.top - outside - top, bottom - room.bottom - outside)
      }
      if (box.matches('[role="combobox"]')) break
    }
    return { cut, descends: ink.actualBoundingBoxDescent }
  })
}

test('a chosen kind and priority show their letters whole, tails included', async ({ page }) => {
  await openComposer(page, 1280)
  for (const [field, value] of [
    ['Kind', 'Bug'],
    ['Priority', 'Urgent'],
  ] as const) {
    // Not within the dialog by its name, which follows the kind.
    const button = page.getByRole('combobox', { name: field, exact: true })
    await button.click()
    await page.getByRole('option', { name: value }).click()
    await expect(button).toContainText(value)
    const { cut, descends } = await lettersCut(button)
    expect(descends, `${value} has a tail under its line`).toBeGreaterThan(1)
    expect(cut, `${field}: ${value}`).toBeLessThanOrEqual(0.5)
  }
})

for (const { width, height } of [
  { width: 1280, height: 720 },
  { width: 390, height: 480 },
]) {
  test(`required title and destination stay clear at ${String(width)} × ${String(height)}`, async ({
    page,
  }) => {
    const { dialog, sent } = await openComposer(page, width, height, true)
    const title = dialog.getByRole('textbox', { name: 'Title' })
    const create = dialog.getByRole('button', { name: 'Create', exact: true })
    const destination = dialog.getByRole('switch', { name: 'Into “Backlog”' })
    const instruction = 'Enter a title to create it.'
    await expect(title).toBeFocused()
    await expect(title).toHaveAccessibleDescription(instruction)
    await expect(create).toHaveAccessibleDescription(instruction)
    await expect(create).toBeDisabled()
    await expect(dialog.getByText(instruction, { exact: true })).toBeInViewport()
    for (const label of ['Kind', 'Priority'])
      await expect(dialog.getByText(label, { exact: true })).toBeInViewport()
    await expect(destination).toBeInViewport({ ratio: 1 })

    await title.fill('Ship the parser')
    await expect(create).toBeEnabled()
    const description = dialog.getByRole('textbox', { name: 'Description', exact: true })
    const draft = Array.from({ length: 30 }, () => 'A step in the parser rollout.').join('\n')
    await description.fill(draft)
    await description.press('End')
    await expect(description).toBeFocused()
    await expect(destination).toBeInViewport({ ratio: 1 })
    await destination.press('Space')
    await expect(destination).toHaveAttribute('aria-checked', 'true')
    await create.click()
    await expect.poll(() => sent.length).toBe(1)
    expect(sent[0]).toMatchObject({ description: draft, state: 'backlog' })
  })
}

// The labels stand beside the project on a desktop and under it on a phone, where a chip and
// the input took two lines in half the dialog; the parent has a row of its own, where half the
// dialog left a goal's title 172px in its field and in its list, six lines of it.
for (const { width, alone } of [
  { width: 1280, alone: { Labels: false, Parent: true } },
  { width: 390, alone: { Labels: true, Parent: true } },
] as const) {
  test(`at ${width}px an open list stands under its field and inside the dialog`, async ({
    page,
  }) => {
    const { dialog } = await openComposer(page, width)
    for (const name of ['Labels', 'Parent'] as const) {
      const field = dialog.getByRole('combobox', { name, exact: true })
      await field.click()
      const list = page.getByRole('listbox', { name })
      await expect(list.getByRole('option').first()).toBeVisible()
      const box = await measured(field.locator('xpath=..'))
      const shown = await measured(list)
      const frame = await measured(dialog)
      expect(Math.round(shown.x)).toBe(Math.round(box.x))
      expect(Math.round(shown.width)).toBe(Math.round(box.width))
      // Alone on its row, a field keeps the same inset from both edges of the dialog.
      const before = box.x - frame.x
      const after = frame.x + frame.width - box.x - box.width
      expect(Math.abs(before - after) < 1, name).toBe(alone[name])
      expect(shown.y).toBeGreaterThan(box.y + box.height)
      expect(shown.x + shown.width).toBeLessThanOrEqual(frame.x + frame.width)
      expect(shown.y + shown.height).toBeLessThanOrEqual(900)
      // In front of the dialog, not behind it: its first row is what a press there reaches.
      const first = list.getByRole('option').first()
      const row = await measured(first)
      const reached = await page.evaluate(
        ([x, y]) => document.elementFromPoint(x, y)?.closest('[role="option"]')?.textContent,
        [row.x + row.width / 2, row.y + row.height / 2] as const,
      )
      expect(reached).toBe(await first.textContent())
      await page.keyboard.press('Escape')
      await expect(list).toHaveCount(0)
    }
  })
}

test('a pointer opens the goal list over an empty search, the chosen goal standing in it', async ({
  page,
}) => {
  const { dialog } = await openComposer(page, 1280)
  const goal = dialog.getByRole('combobox', { name: 'Parent', exact: true })
  await expect(goal).toHaveValue('No goal')
  await goal.click()
  const list = page.getByRole('listbox', { name: 'Parent' })
  await expect(list).toBeVisible()
  // Nothing painted as selected: the whole value stood highlighted on every press. The words
  // stay in sight as the field's placeholder, and whatever is typed searches from nothing.
  await expect(goal).toHaveValue('')
  await expect(goal).toHaveAttribute('placeholder', 'No goal')
  await page.keyboard.type('rew')
  await expect(goal).toHaveValue('rew')
  await expect(list.getByRole('option')).toHaveText([`MAIN-12 · ${GOAL_TITLE}In progress`])
  // Left without a choice, the field says what is still chosen.
  await dialog.getByRole('heading', { name: 'New task' }).click()
  await expect(list).toHaveCount(0)
  await expect(goal).toHaveValue('No goal')
  await expect(goal).not.toHaveAttribute('placeholder')
})

test('a goal chosen with the pointer leaves the caret in its field, as one chosen by keys does', async ({
  page,
}) => {
  const { dialog } = await openComposer(page, 1280)
  const goal = dialog.getByRole('combobox', { name: 'Parent', exact: true })
  await goal.click()
  const list = page.getByRole('listbox', { name: 'Parent' })
  await list.getByRole('option', { name: new RegExp(`^MAIN-12 · ${GOAL_TITLE}`, 'u') }).click()
  await expect(list).toHaveCount(0)
  await expect(goal).toHaveValue(`MAIN-12 · ${GOAL_TITLE}`)
  // The pressed option took the focus and went with the list: it fell to the page, and the
  // next Tab started from the top of the document.
  await expect(goal).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await expect(dialog.getByRole('combobox', { name: 'Labels', exact: true })).toBeFocused()

  // Labels, several values: the field keeps the caret after a press too.
  const labels = dialog.getByRole('combobox', { name: 'Labels', exact: true })
  await labels.click()
  await page
    .getByRole('listbox', { name: 'Labels' })
    .getByRole('option', { name: 'backend' })
    .click()
  await expect(labels).toBeFocused()
})
