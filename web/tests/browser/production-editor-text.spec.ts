import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installDiscussionBackend } from './discussionBackend.ts'
import { box, linesTall, openCard, selection, settledBox } from './editorPage.ts'
import { spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'

/** What agents write: anchors the planning system resolves, a table and a fence. */
const AGENT_TEXT = [
  '## Goal <!-- kb:x -->',
  '',
  '| Column | Value |',
  '| --- | :---: |',
  '| a | `x` |',
  '',
  '```python',
  'def f(x):',
  '    return x * 2  # <b>not html</b>',
  '```',
  '',
  'Line with two spaces  ',
  'next line, *stars*, _underscores_, \\escapes and #12.',
].join('\n')

test('a comment with an anchor, a table and a fence is sent byte for byte as it was typed', async ({
  page,
}) => {
  const { backend, drawer, comment } = await openCard(page)
  await comment.click()
  await page.keyboard.insertText(AGENT_TEXT)
  await expect(comment).toHaveValue(AGENT_TEXT)
  await drawer
    .locator('.discussion-form')
    .getByRole('button', { name: 'Add note', exact: true })
    .click()
  await expect(comment).toHaveValue('')
  expect(backend.writes.at(-1)?.body).toBe(AGENT_TEXT)
})

/** A real card with this description, its editor open. */
async function editDescription(page: Page, description: string) {
  const backend = await installDiscussionBackend(page)
  backend.item.description = description
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
  await page.locator('.work-item-column[data-state="dev"] .work-item-tile').first().click()
  const drawer = page.locator('.drawer')
  await drawer.getByRole('button', { name: 'Edit description', exact: true }).click()
  const field = drawer.getByRole('textbox', { name: 'Description', exact: true })
  await expect(field).toBeFocused()
  return { backend, drawer, field }
}

/** Save with nothing changed and read what went out. */
async function savedUnedited(page: Page, description: string): Promise<unknown> {
  const { backend, drawer } = await editDescription(page, description)
  await drawer.getByRole('button', { name: 'Save description', exact: true }).click()
  await expect(drawer.locator('.description-form')).toHaveCount(0)
  return backend.writes.at(-1)?.description
}

for (const press of ['Save description', 'Cancel']) {
  test(`${press} hands focus back to the button that opened the editor`, async ({ page }) => {
    const { drawer } = await editDescription(page, AGENT_TEXT)
    await drawer.getByRole('button', { name: press, exact: true }).click()
    await expect(drawer.locator('.description-form')).toHaveCount(0)
    await expect(
      drawer.getByRole('button', { name: 'Edit description', exact: true }),
    ).toBeFocused()
  })
}

for (const description of [AGENT_TEXT, AGENT_TEXT.replaceAll('\n', '\r\n')]) {
  test(`a description saved with no edit keeps every byte, ${description.includes('\r') ? 'CRLF' : 'LF'} line ends included`, async ({
    page,
  }) => {
    expect(await savedUnedited(page, description)).toBe(description)
  })
}

test('a description as long as the service stores still opens, and saves whole', async ({
  page,
}) => {
  // The service's own bound on a description, in `server/planning/model.py`.
  const description = 'Длинная строка плана.\n'.repeat(900).padEnd(20_000, 'x')
  expect(description).toHaveLength(20_000)
  expect(await savedUnedited(page, description)).toBe(description)
})

test('a description typed to the limit in characters is saved and read again whole, and a longer one is not sent', async ({
  page,
}) => {
  const description = `🍵${'x'.repeat(19_998)}Я`
  const { backend, drawer, field } = await editDescription(page, 'old')
  await field.press('ControlOrMeta+a')
  await page.keyboard.insertText(`${description}!`)
  await expect(field).toHaveValue(`${description}!`)
  await expect(field).toHaveAccessibleDescription('Shorten the text to 20000 characters.')
  const save = drawer.getByRole('button', { name: 'Save description', exact: true })
  await expect(save).toBeDisabled()
  await field.press('ControlOrMeta+Enter')
  await field.press('Backspace')
  await expect(field).toHaveValue(description)
  expect(backend.writes).toHaveLength(0)
  await save.click()
  await expect(drawer.locator('.description-form')).toHaveCount(0)
  expect(backend.writes.at(-1)?.description).toBe(description)
  // Read again from the start: the card opens on it, and saved untouched it is the same text.
  await page.reload()
  const edit = drawer.getByRole('button', { name: 'Edit description', exact: true })
  await edit.click()
  await expect(field).toHaveValue(description)
  await save.click()
  await expect.poll(() => backend.writes.length).toBe(2)
  expect(backend.writes.at(-1)?.description).toBe(description)
})

test('a card whose description is past what the service stores is refused, not cut', async ({
  page,
}) => {
  const backend = await installDiscussionBackend(page)
  backend.item.description = `🍵${'x'.repeat(20_000)}`
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
  await page.locator('.work-item-column[data-state="dev"] .work-item-tile').first().click()
  await expect(page.getByText('Could not load this view')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Edit description' })).toHaveCount(0)
})

/**
 * A real press on Edit description, and what it has to leave in view: the frame starting
 * under the tabs that pin over the card's scroller, with its toolbar and first line
 * showing. Where the card stood must not matter, so it is pressed from where the card
 * opens and with the button scrolled up to just under the tabs.
 */
async function pressEdit(
  page: Page,
  [width, height]: readonly [number, number],
  text: string,
  scrolled: boolean,
) {
  await page.setViewportSize({ width, height })
  const backend = await installDiscussionBackend(page)
  backend.item.description = text
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
  await page.locator('.work-item-column[data-state="dev"] .work-item-tile').first().click()
  const drawer = page.locator('.drawer')
  await expect(drawer).toHaveCSS('transform', 'none')
  const edit = drawer.getByRole('button', { name: 'Edit description', exact: true })
  await expect(edit).toBeVisible()
  const scroller = await box(drawer.locator('.drawer-frame-body'))
  const tabs = drawer.locator('.drawer-frame-tabs')
  if (scrolled) {
    const button = await box(edit)
    const pinned = await box(tabs)
    await page.mouse.move(scroller.x + scroller.width / 2, scroller.y + scroller.height / 2)
    await page.mouse.wheel(0, button.y - pinned.y - pinned.height - 4)
    await settledBox(edit)
  }

  await edit.click()
  const field = drawer.getByRole('textbox', { name: 'Description', exact: true })
  await expect(field).toBeFocused()
  const surface = drawer.locator('.description-form .markdown-surface')
  const frame = await settledBox(surface)
  const pinned = await box(tabs)
  expect(frame.y).toBeGreaterThanOrEqual(pinned.y + pinned.height)
  await expect(surface.getByRole('button', { name: 'Bold', exact: true })).toBeInViewport({
    ratio: 1,
  })
  // A line of the text, under the toolbar, is inside the scroller too.
  const { y: textTop } = await box(field)
  expect(textTop + 40).toBeLessThanOrEqual(scroller.y + scroller.height)
  return { field, frame, scroller }
}

for (const size of [
  [1024, 800],
  [390, 844],
  [1024, 600],
] as const) {
  for (const scrolled of [false, true]) {
    const from = scrolled ? 'with the button under the tabs' : 'from where the card opens'

    test(`a long description opens at its start, ${from}, at ${size.join('x')}`, async ({
      page,
    }) => {
      const long = 'Длинная строка плана.\n'.repeat(200)
      const { field } = await pressEdit(page, size, long, scrolled)
      expect(await selection(field)).toEqual([0, 0])
      expect(await field.evaluate((control) => control.scrollTop)).toBe(0)
    })

    test(`a short description keeps its caret at the end and all of it in view, ${from}, at ${size.join('x')}`, async ({
      page,
    }) => {
      const { field, frame, scroller } = await pressEdit(page, size, AGENT_TEXT, scrolled)
      expect(await selection(field)).toEqual([AGENT_TEXT.length, AGENT_TEXT.length])
      expect(frame.y + frame.height).toBeLessThanOrEqual(scroller.y + scroller.height + 1)
    })
  }
}

test('the description and the new task’s dialog ask for their own height, and the dialog has no foot', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  const { drawer } = await openCard(page)
  await drawer.getByRole('button', { name: 'Edit description', exact: true }).click()
  const description = drawer.getByRole('textbox', { name: 'Description', exact: true })
  expect(await linesTall(description)).toBe(6)
  const form = drawer.locator('.description-form')
  // The heading over it names it, so there is no second label.
  await expect(form.locator('label.markdown-label')).toHaveCount(0)
  await expect(form.locator('.markdown-foot').getByRole('button')).toHaveText([
    'Cancel',
    'Save description',
  ])
  await form.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)

  await page.getByRole('button', { name: 'New task', exact: true }).first().click()
  const dialog = page.getByRole('dialog', { name: 'New task' })
  const field = dialog.getByRole('textbox', { name: 'Description', exact: true })
  // Three, so the condition's field and its hint stand in the dialog without a scroll.
  expect(await linesTall(field)).toBe(3)
  // Nothing heads it in a dialog, so it keeps its label, and a press on it finds the field.
  await dialog.locator('label.markdown-label').click()
  await expect(field).toBeFocused()
  await expect(dialog.locator('.markdown-foot')).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Bold', exact: true }).click()
  await expect(field).toHaveValue('****')
  await expect(dialog).toBeVisible()
})
