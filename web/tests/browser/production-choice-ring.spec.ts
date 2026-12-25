/**
 * A choice made with the pointer rings nothing: not the option under it, not the trigger the
 * list hands focus back to. The library moves that focus by script, from a press whose own
 * focus it prevented, and the browser rings such a focus unless the last focus it made itself
 * was a pointer's. The same choice made with the keys rings each stop on the way, and so does
 * the row of a list whose field keeps focus and only names it.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { boardRoute, serve } from './boardPage.ts'
import { menu, openFacet, openSpace } from './filterPage.ts'
import { openFinder } from './finderPage.ts'
import { frames } from './frames.ts'
import { projectId, spaceRef, spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'
import { openScope, scopeButton } from './workspacePage.ts'

/**
 * What holds focus, and whether it is drawn ringed, two frames after the last change: a key or a
 * press moves focus, and a ring drawn for it shows in the computed style only once the frame after
 * it is drawn.
 */
async function focusShown(page: Page) {
  await frames(page.locator(':root'))
  return page.evaluate(() => {
    const node = document.activeElement
    if (!(node instanceof HTMLElement) || node === document.body) return null
    return {
      role: node.getAttribute('role') ?? node.localName,
      text: node.textContent?.trim() ?? '',
      visible: node.matches(':focus-visible'),
      outline: getComputedStyle(node).outlineStyle,
    }
  })
}

async function expectQuiet(page: Page, role: string) {
  const shown = await focusShown(page)
  expect(shown, `focus stands on a ${role}`).toMatchObject({ role })
  expect(shown, `the ${role} pressed through rings nothing`).toMatchObject({
    visible: false,
    outline: 'none',
  })
}

async function expectRinged(page: Page, role: string) {
  const shown = await focusShown(page)
  expect(shown, `the keys ring the ${role} they reach`).toMatchObject({
    role,
    visible: true,
    outline: 'solid',
  })
}

/** Opens a choice with a press, crosses its options under the pointer and picks one. */
async function chooseWithPointer(page: Page, trigger: Locator, option: RegExp) {
  await trigger.click()
  // The list opens with focus on the option chosen before.
  await expect(page.locator('[role="option"]:focus')).toHaveCount(1)
  await expectQuiet(page, 'option')
  const options = page.getByRole('option')
  // Every option the pointer crosses takes focus from the list: none of them rings.
  for (const index of [1, 0]) {
    await options.nth(index).hover()
    await expect(options.nth(index)).toBeFocused()
    await expectQuiet(page, 'option')
  }
  await page.getByRole('option', { name: option }).click()
  await expect(page.getByRole('listbox')).toHaveCount(0)
  await expect(trigger).toBeFocused()
  await expectQuiet(page, 'combobox')
}

async function openComposer(page: Page) {
  await installBackend(page)
  await page.goto(boardRoute())
  await page.getByRole('button', { name: 'New task' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toHaveAccessibleName('New task')
  await expect(dialog).toHaveCSS('transform', 'none')
  return dialog
}

async function openChoices(page: Page, width: number) {
  await page.setViewportSize({ width, height: 800 })
  await installBackend(page)
  await serve(page)
  await page.goto(boardRoute())
  await expect(page.locator('.work-item-board [data-reference]').first()).toBeVisible()
}

/** A report over the main space, whose bar keeps the button of the scope. */
async function openReport(page: Page, options: Parameters<typeof installBackend>[1] = {}) {
  await installBackend(page, options)
  await page.goto(serializePlatformRoute({ module_id: 'decisions', scope: spaceScope }))
  await expect(scopeButton(page)).toBeVisible()
}

test('a first press on the desktop opens a report’s scope and a space choice rings nothing', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await openReport(page)
  const dialog = await openScope(page)
  await expect(dialog).toHaveAccessibleName('Space and project')
  await chooseWithPointer(
    page,
    dialog.getByRole('combobox', { name: 'Space', exact: true }),
    /^MAIN/u,
  )
})

test('a first press on a phone chooses the view and rings nothing', async ({ page }) => {
  await openChoices(page, 390)
  const view = page.locator('[data-workspace-view]')
  await view.click()
  const modes = page.locator('[data-choice="mode"]').getByRole('menuitemradio')
  await expect(modes.first()).toBeChecked()
  // The button has named what is chosen, so nothing over the views says it again.
  await expect(page.getByRole('menu').getByRole('group', { name: 'View' })).toBeVisible()
  await expect(page.getByRole('menu')).toHaveText(/^\s*Kanban\s*List\s*Graph\s*$/u)
  for (const index of [1, 0]) {
    await modes.nth(index).hover()
    await expect(modes.nth(index)).toBeFocused()
    await expectQuiet(page, 'menuitemradio')
  }
  await page.getByRole('menuitemradio', { name: 'List', exact: true }).click()
  await expect(page.getByRole('menu')).toBeHidden()
  await expect(view).toHaveText('List', { useInnerText: true })
  await expect(view).toBeFocused()
  await expectQuiet(page, 'button')
})

for (const width of [1280, 390]) {
  test(`at ${width}px a choice by the pointer rings nothing and one by the keys rings`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    const dialog = await openComposer(page)
    const kind = dialog.getByRole('combobox', { name: 'Kind', exact: true })
    const priority = dialog.getByRole('combobox', { name: 'Priority', exact: true })
    await chooseWithPointer(page, kind, /^Goal$/u)
    await expect(kind).toContainText('Goal')
    await expect(dialog).toHaveAccessibleName('New goal')
    await chooseWithPointer(page, priority, /^High/u)
    await expect(priority).toContainText('High')

    // The same trigger, now from the keys: the list opens on the chosen option and the
    // arrows walk it, ringed at each step, and the choice hands back a ringed trigger. The
    // pointer goes off the dialog first, or the list opens under it and it chooses there.
    await page.mouse.move(0, 0)
    await page.keyboard.press('Enter')
    await expect(page.getByRole('option', { name: /^High/u })).toBeFocused()
    await expectRinged(page, 'option')
    await page.keyboard.press('ArrowDown')
    // The list moves focus in a timer after the key, so a read at once may find the option left.
    await expect(page.getByRole('option', { name: /^High/u })).not.toBeFocused()
    await expectRinged(page, 'option')
    // The value's word: the row says what the priority means under it, the trigger does not.
    const reached = (await page.locator('[role="option"]:focus .facet-word').textContent()) ?? ''
    expect(reached).not.toBe('')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('listbox')).toHaveCount(0)
    await expect(priority).toBeFocused()
    await expect(priority).toContainText(reached)
    await expectRinged(page, 'combobox')

    // A Tab after a press rings where it lands, as it always has.
    await priority.click()
    await page.getByRole('option').first().click()
    await expectQuiet(page, 'combobox')
    await page.keyboard.press('Shift+Tab')
    await expect(kind).toBeFocused()
    await expectRinged(page, 'combobox')
  })
}

/** Every kind of list with a row it is on, opened by a press, and its rows. */
const LISTS: Record<string, (page: Page) => Promise<Locator>> = {
  'a menu': async (page) => {
    await openChoices(page, 390)
    await page.locator('[data-workspace-view]').click()
    return page.getByRole('menuitemradio')
  },
  'a choice': async (page) => {
    const dialog = await openComposer(page)
    await dialog.getByRole('combobox', { name: 'Priority', exact: true }).click()
    return page.getByRole('option')
  },
  'a field that finds its choices': async (page) => {
    const dialog = await openComposer(page)
    await dialog.getByRole('combobox', { name: 'Labels', exact: true }).click()
    return page.getByRole('option')
  },
  'the filter': async (page) => {
    await openSpace(page)
    await openFacet(page, 'Label')
    return menu(page).getByRole('group', { name: 'Label', exact: true }).getByRole('option')
  },
  'the finder': async (page) => {
    const dialog = await openFinder(page, 1280, ['The first', 'The second', 'The third'])
    await dialog.getByRole('combobox').click()
    return dialog.getByRole('option')
  },
}
for (const [name, open] of Object.entries(LISTS))
  test(`the row ${name} is on is ringed inside its edge by a key and not by the pointer`, async ({
    page,
  }) => {
    const rows = await open(page)
    const on = page.locator('[data-highlighted]')
    await rows.nth(1).hover()
    await expect(rows.nth(1)).toHaveAttribute('data-highlighted')
    await expect(on).toHaveCount(1)
    await expect(on).toHaveCSS('outline-style', 'none')
    await page.keyboard.press('ArrowUp')
    await expect(rows.nth(0)).toHaveAttribute('data-highlighted')
    await expect(on).toHaveCount(1)
    await expect(on).toHaveCSS('outline-style', 'solid')
    await expect(on).toHaveCSS('outline-width', '2px')
    await expect(on).toHaveCSS('outline-offset', '-2px')
  })

for (const width of [1280, 390])
  test(`at ${width}px the search inside a choice shows where the keyboard focus went`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    const contextSpaces = Array.from({ length: 8 }, (_, index) => ({
      ...spaceRef,
      space_key: index ? `SPACE${index}` : spaceRef.space_key,
      name: index ? `Example space ${index}` : 'Main space',
      default_project: projectId,
      projects: [{ project_id: projectId, display_name: 'Example Project' }],
      other_space_projects: [],
    }))
    await openReport(page, { contextSpaces })
    const dialog = await openScope(page)
    const space = dialog.getByRole('combobox', { name: 'Space', exact: true })
    await space.press('Enter')
    const search = page.getByRole('searchbox', { name: 'Find a space' })
    await expect(search).toBeFocused()
    await expect(search).toHaveCSS('outline-style', 'solid')
    await expect(search).toHaveCSS('outline-width', '2px')
    const focused = page.getByRole('listbox').locator(':focus-within')
    expect(await focused.count()).toBeGreaterThan(0)
    expect(
      await focused.evaluateAll(
        (nodes) => nodes.filter((node) => getComputedStyle(node).outlineStyle !== 'none').length,
      ),
    ).toBe(1)
    await search.fill('Example space 7')
    await expect(page.getByRole('option')).toHaveCount(1)
    await expect(search).toHaveCSS('outline-style', 'solid')
  })

test('scope search cancels, tabs between choices and commits the focused result', async ({
  page,
}) => {
  const projects = Array.from({ length: 8 }, (_, i) => ({
    project_id: i ? `module-${i}` : projectId,
    display_name: i ? `Module ${i}` : 'Example Project',
  }))
  const contextSpaces = Array.from({ length: 8 }, (_, i) => ({
    ...spaceRef,
    space_key: i ? `SPACE${i}` : spaceRef.space_key,
    name: i ? `Workspace ${i}` : 'Main space',
    default_project: projectId,
    projects,
    other_space_projects: [],
  }))
  await openReport(page, { contextSpaces })
  const dialog = await openScope(page)
  const space = dialog.getByRole('combobox', { name: 'Space', exact: true })
  const project = dialog.getByRole('combobox', { name: 'Project', exact: true })
  const search = page.getByRole('searchbox', { name: 'Find a project' })
  await project.press('Enter')
  await search.fill('Module 5')
  await expect(page.getByRole('option')).toHaveCount(1)
  await search.press('Escape')
  await expect(project).toBeFocused()
  await expect(project).toContainText('All projects')
  await project.press('Enter')
  await expect(search).toHaveValue('')
  await expect(page.getByRole('option')).toHaveCount(9)
  await search.press('Shift+Tab')
  await expect(space).toBeFocused()
  await space.press('Enter')
  const spaces = page.getByRole('searchbox', { name: 'Find a space' })
  await spaces.fill('Workspace 6')
  await spaces.press('ArrowDown')
  await expect(page.getByRole('option', { name: /Workspace 6/u })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(project).toBeFocused()
  await project.press('Enter')
  await search.fill('Example')
  await search.press('ArrowDown')
  await expect(page.getByRole('option', { name: 'Example Project' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(scopeButton(page)).toHaveAccessibleName(/MAIN · Example Project$/u)
  await openScope(page)
  await space.press('Enter')
  await expect(spaces).toHaveValue('')
  await spaces.fill('Workspace 6')
  await spaces.press('ArrowDown')
  await expect(page.getByRole('option', { name: /Workspace 6/u })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/SPACE6/u)
})
