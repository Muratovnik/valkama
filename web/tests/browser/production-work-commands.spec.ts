import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { openBoard, openList } from './boardPage.ts'
import { contrastOf, painted } from './kindColorsPage.ts'
import { brief, identity, serveSpace, stateOf } from './longSpace.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { globalScope, spaceRef, spaceScope, workItem } from './planningFixtures.ts'
import { itemAnswer } from './servedAnswers.ts'
import { test } from './test.ts'

const CASES = [
  {
    columns: 'Go to column',
    modes: ['Kanban', 'List', 'Graph'],
    groupings: ['No grouping', 'By goal', 'By stage', 'By project'],
    save: 'Save view…',
    sort: 'Sort: Queue order…',
    view: 'View: Kanban',
    group: 'Grouping',
    views: 'Saved views',
    apply: 'Apply (51)',
    bulk: 'Bulk edit tasks…',
    sections: 'Sections',
    dialog: 'Bulk edit tasks',
    find: 'Find in the list',
    guide: 'Keyboard shortcuts',
    // One tab, and the navigation at the side with an edge to move.
    keysAway: ['Ctrl+K / ⌘K', 'Alt+Shift+↑ / Alt+Shift+↓', '← / →', 'Enter'],
    label: 'Add labels',
    removeLabel: 'Remove label',
    locale: 'en',
    more: 'Show more (1)',
    next: 'Next match',
    previous: 'Previous match',
    preview: 'Preview (51)',
    saved: 'Saved',
    undo: 'Undo',
    undone: 'Undone',
    search: 'Find a command or shortcut',
    action: 'Choose action (51)',
    select: 'Replace with open matches (51)',
    selected: 'Selected: 51',
    showing: 'Showing 50 of 51',
    width: 1440,
  },
  {
    columns: 'К колонке',
    modes: ['Канбан', 'Список', 'Граф'],
    groupings: ['Без группировки', 'По цели', 'По этапу', 'По проекту'],
    save: 'Сохранить вид…',
    sort: 'Сортировка: Порядок очереди…',
    view: 'Вид: Канбан',
    group: 'Группировка',
    views: 'Сохранённые виды',
    apply: 'Применить (51)',
    bulk: 'Массовое редактирование…',
    sections: 'Разделы продукта',
    dialog: 'Массовое редактирование задач',
    find: 'Поиск по списку',
    guide: 'Сочетания клавиш',
    // On a phone the navigation is a bar on top: it has no edge.
    keysAway: ['Ctrl+K / ⌘K', 'Alt+Shift+↑ / Alt+Shift+↓'],
    label: 'Добавить метки',
    removeLabel: 'Убрать метку',
    locale: 'ru',
    more: 'Показать ещё (1)',
    next: 'Следующее совпадение',
    previous: 'Предыдущее совпадение',
    preview: 'Предпросмотр (51)',
    saved: 'Сохранено',
    undo: 'Вернуть',
    undone: 'Возвращено',
    search: 'Найти команду или сочетание клавиш',
    action: 'К действию (51)',
    select: 'Заменить на открытые по фильтру (51)',
    selected: 'Выбрано: 51',
    showing: 'Показано 50 из 51',
    width: 390,
  },
] as const

const EDIT_ROUTE = '**/api/planning/work-item/reviewed-field'
const LABEL = `fixture-${'w'.repeat(55)}🍵`
const LAST = 'MAIN-151'

type Edit = { expected_revision: number; id: string; labels_add: string[] }

const commands = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

async function start(page: Page, { width, locale }: (typeof CASES)[number]) {
  await page.setViewportSize({ width, height: 720 })
  await page.addInitScript((lang) => localStorage.setItem('valkama-locale', lang), locale)
  await installBackend(page)
}

async function helpButton(page: Page, words: (typeof CASES)[number]) {
  const sections = commands(page, words.sections)
  if (await sections.isVisible()) await sections.click()
  return commands(page, words.guide)
}

const deferred = {
  state_id: identity(950),
  key: 'deferred',
  category: 'deferred',
  name: 'Deferred',
  is_terminal: false,
} as const

test('board actions distinguish on-screen marks from all matches and drop a prior filter', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await installBackend(page)
  const items = Array.from({ length: 40 }, (_, index) =>
    brief(101 + index, stateOf(0), {
      title: index < 2 ? 'Priority review' : 'Other',
      labels: index === 1 ? ['delivery'] : [],
      revision: 3,
    }),
  )
  await serveSpace(page, items)
  const writes: Edit[] = []
  await page.route(EDIT_ROUTE, async (route) => {
    const body = route.request().postDataJSON() as Edit
    writes.push(body)
    await route.fulfill({
      json: {
        ...workItem,
        work_item_id: items[0].work_item_id,
        reference: items[0].reference,
        number: items[0].number,
        labels: ['delivery'],
        revision: 4,
      },
    })
  })
  await openBoard(page, { group: 'none', sort: 'reference' })
  await commands(page, 'Bulk edit tasks…').click()
  const actions = page.getByRole('region', { name: 'Bulk edit tasks' })
  const marks = page.getByRole('checkbox', { name: /^Select MAIN-/u })
  const shown = actions.getByRole('button', { name: /^Open on screen/u })
  await expect(shown).toBeEnabled()
  await shown.click()
  const selected = page.getByRole('checkbox', { name: /^Select MAIN-/u, checked: true })
  const count = await selected.count()
  expect(count).toBeGreaterThan(0)
  expect(count).toBeLessThan(40)
  await expect(shown).toHaveText(`Open on screen (${count})`)
  for (const mark of await selected.all()) await expect(mark).toBeInViewport({ ratio: 0.99 })
  await commands(page, 'Open matches (40)').click()
  await expect(actions.getByRole('status')).toContainText('Selected: 40')
  await page.getByRole('combobox', { name: 'Filter work' }).fill('Priority review')
  await expect(marks).toHaveCount(2)
  await expect(actions.getByRole('status')).toContainText('Selection cleared')
  await expect(selected).toHaveCount(0)
  await commands(page, 'Open matches (2)').click()
  await commands(page, 'Choose action (2)').click()
  const dialog = page.getByRole('dialog', { name: 'Bulk edit tasks' })
  // The label the space already has is offered, and choosing it needs no typing of the whole.
  await page.keyboard.type('deliv')
  await page
    .getByRole('listbox', { name: 'Add labels' })
    .getByRole('option', { name: 'delivery', exact: true })
    .click()
  await expect(dialog.getByRole('button', { name: 'Remove label delivery' })).toBeVisible()
  await commands(page, 'Preview (2)').click()
  await expect(dialog.getByRole('listitem')).toHaveCount(2)
  await expect(dialog.getByRole('listitem').filter({ hasText: 'MAIN-102' })).toContainText(
    'Already set',
  )
  expect(writes).toEqual([])
  await commands(page, 'Apply (1)').click()
  await expect(dialog.getByRole('listitem').filter({ hasText: 'MAIN-101' })).toContainText('Saved')
  expect(writes).toEqual([
    expect.objectContaining({ id: identity(101), expected_revision: 3, labels_add: ['delivery'] }),
  ])
})

for (const words of CASES) {
  test(`shortcut help follows the active settings tab in ${words.locale}`, async ({ page }) => {
    await start(page, words)
    await page.goto(serializePlatformRoute({ module_id: 'settings', scope: globalScope }))
    await expect(page.locator('.settings-general')).toBeVisible()
    const launcher = await helpButton(page, words)
    await launcher.click()
    const help = page.getByRole('dialog', { name: words.guide, exact: true })
    await expect(help.locator('dd')).toHaveText([...words.keysAway])
    await expect(help.getByRole('textbox')).toHaveCount(0)
  })

  test(`an empty board opens shortcut help directly at ${words.width}px in ${words.locale}`, async ({
    page,
  }) => {
    await start(page, words)
    await openBoard(page)
    const input = page.locator('.workspace-filter input')
    await input.press('?')
    await expect(input).toHaveValue('?')
    await expect(page.getByRole('dialog', { name: words.guide })).toHaveCount(0)
    await input.fill('zz9')
    await page.keyboard.press('Escape')
    await expect(commands(page, words.bulk)).toHaveCount(0)
    const help = await helpButton(page, words)
    await expect(help).toBeInViewport({ ratio: 1 })
    await expect(commands(page, words.columns)).toHaveCount(0)
    await expect(help).toContainText('?')
    await help.click()
    await expect(page.getByRole('menu')).toHaveCount(0)
    await expect(page.getByRole('dialog', { name: words.guide, exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(help.or(commands(page, words.sections))).toBeFocused()
    await expect(input).toHaveValue('zz9')
    await expectNoSilentClipping(page, 'Empty board with direct shortcut help')
  })

  test(`View controls fit at 720px and scrolling reaches a distant fold in ${words.locale}`, async ({
    page,
  }) => {
    await start(page, words)
    await serveSpace(
      page,
      [
        brief(101, stateOf(0), { title: 'Review the revised delivery schedule' }),
        ...Array.from({ length: 17 }, (_, index) =>
          brief(102 + index, stateOf(0), { state: deferred }),
        ),
      ],
      [],
      { states: [{ ...deferred, position: 6 }] },
    )
    await openBoard(page, { group: 'none' })
    await expect(commands(page, words.columns)).toHaveCount(0)
    const trigger = commands(page, words.view)
    await expect(trigger).toHaveText(words.view.replace(/^.+: /u, ''))
    await trigger.click()
    const menu = page.getByRole('menu')
    await expect(menu).toBeInViewport({ ratio: 1 })
    const modes = menu.locator('[data-choice="mode"]').getByRole('menuitemradio')
    await expect(modes).toHaveText([...words.modes])
    await expect(modes.first()).toBeChecked()
    await expect(menu.getByRole('menuitemradio')).toHaveCount(words.modes.length)
    for (const name of words.modes)
      await expect(menu.getByRole('menuitemradio', { name, exact: true })).toBeInViewport({
        ratio: 1,
      })
    await page.keyboard.press('Escape')
    await commands(page, words.group).click()
    await expect(menu.getByRole('menuitemradio')).toHaveText([...words.groupings])
    for (const name of words.groupings)
      await expect(menu.getByRole('menuitemradio', { name, exact: true })).toBeInViewport({
        ratio: 1,
      })
    await page.keyboard.press('Escape')
    await expect(commands(page, words.sort)).toBeInViewport({ ratio: 1 })
    await commands(page, words.views).click()
    await expect(menu.getByRole('menuitem', { name: words.save, exact: true })).toBeInViewport({
      ratio: 1,
    })
    await page.keyboard.press('Escape')
    const bulk = commands(page, words.bulk)
    await expect(bulk).toBeInViewport({ ratio: 1 })
    await bulk.click()
    await expect(page.getByRole('region', { name: words.dialog })).toBeInViewport()
    await expect(bulk).toHaveAttribute('aria-expanded', 'true')
    await page.keyboard.press('Escape')
    await expect(bulk).toHaveAttribute('aria-expanded', 'false')
    await expect(bulk).toBeFocused()

    const fold = page.locator(`[data-column-fold="${deferred.state_id}"][aria-expanded="false"]`)
    await expect(fold).toBeVisible()
    await expect(fold).not.toBeInViewport()
    const board = page.locator('.work-item-board')
    await board.hover()
    await page.mouse.wheel(await board.evaluate((node) => node.scrollWidth), 0)
    await expect(fold).toBeInViewport({ ratio: 1 })
    await fold.click()
    await expect(
      page.locator(`[data-column-track="${deferred.state_id}"] [data-reference]`).first(),
    ).toBeInViewport()
  })
}

for (const words of CASES)
  test(`Work commands at ${words.width}px in ${words.locale}: local keys and all 51 matches`, async ({
    page,
  }) => {
    await start(page, words)
    const items = Array.from({ length: 51 }, (_, index) =>
      brief(101 + index, stateOf(1), { title: `Fixture task ${101 + index}`, revision: index + 1 }),
    )
    await serveSpace(page, items)
    const writes: Edit[] = []
    const savedItem = (item: (typeof items)[number], labels: string[], revision: number) => ({
      ...workItem,
      work_item_id: item.work_item_id,
      reference: item.reference,
      number: item.number,
      title: item.title,
      labels,
      revision,
    })
    await page.route(EDIT_ROUTE, async (route) => {
      const { labels_add, expected_revision, id } = route.request().postDataJSON() as Edit
      writes.push({ labels_add, expected_revision, id })
      const item = items.find((one) => one.work_item_id === id)
      if (!item) {
        await route.fulfill({ status: 404 })
        return
      }
      await route.fulfill({ json: savedItem(item, labels_add, item.revision + 1) })
    })

    await openList(page, { sort: 'reference' })
    const listHelp = await helpButton(page, words)
    await listHelp.press('Enter')
    const guide = page.getByRole('dialog', { name: words.guide, exact: true })
    const search = guide.getByRole('textbox', { name: words.search })
    await search.fill('Ctrl + F')
    await expect(guide.locator('dt')).toHaveText([words.find])
    await expect(guide.locator('dd')).toHaveText('Ctrl+F / ⌘F')
    await search.fill('F3')
    await expect(guide.locator('dt')).toHaveText([words.next, words.previous])
    await expect(guide.locator('dd')).toHaveText(['F3', 'Shift+F3'])
    await expectNoSilentClipping(page, 'list shortcut help', '[role="dialog"]')
    await search.press('Escape')
    await expect(guide).toBeHidden()
    await expect(commands(page, words.guide).or(commands(page, words.sections))).toBeFocused()

    await openBoard(page)
    const tile = page.locator('[data-reference] .tile-open').first()
    await tile.press('?')
    await search.fill('F3')
    await expect(guide.getByRole('status')).toBeVisible()
    await expect(guide.locator('dt')).toHaveCount(0)
    await search.fill('Ctrl+F')
    await expect(guide.locator('dt')).toHaveCount(0)
    await search.press('Escape')
    await expect(guide).toBeHidden()
    await expect(tile).toBeFocused()

    await openList(page, { sort: 'reference' })
    await commands(page, words.bulk).press('Enter')
    const bulk = page.getByRole('dialog', { name: words.dialog, exact: true })
    const count = bulk.getByRole('status')
    const more = bulk.getByRole('button', { name: words.more, exact: true })
    await expect(count).toContainText(words.showing)
    const visibleTasks = bulk.getByRole('checkbox')
    await expect(visibleTasks).toHaveCount(50)
    const shown = await visibleTasks.count()
    await expect(bulk.getByRole('checkbox', { name: new RegExp(LAST, 'u') })).toHaveCount(0)
    await expect(more).toBeInViewport()
    const countContrast = contrastOf(await painted(count))
    expect(countContrast).toBeGreaterThanOrEqual(4.5)
    await expectNoSilentClipping(page, 'bulk edit selection', '[role="dialog"]')

    await bulk.getByRole('button', { name: words.select, exact: true }).click()
    await expect(count).toContainText(words.selected)
    await bulk.getByRole('button', { name: words.action, exact: true }).press('Enter')
    const label = bulk.getByRole('combobox', { name: words.label, exact: true })
    await label.fill(`${LABEL}!`)
    await expect(label).toHaveValue(`${LABEL}!`)
    await expect(label).toHaveAttribute('aria-invalid', 'true')
    await label.press('Backspace')
    await expect(label).toHaveValue(LABEL)
    await label.press('Control+z')
    await expect(label).toHaveValue(`${LABEL}!`)
    await label.press('Backspace')
    expect(writes).toEqual([])
    // A label at the limit is as wide as a phone's field, and leaving the field makes it a chip:
    // the press that leaves it still lands on the button.
    await bulk.getByRole('button', { name: words.preview, exact: true }).click()
    const review = bulk.getByRole('listitem')
    await expect(review).toHaveCount(51)
    await expect(review.filter({ hasText: LAST })).toContainText(LABEL)
    expect(writes).toEqual([])
    await expectNoSilentClipping(page, 'bulk edit preview', '[role="dialog"]')

    await bulk.getByRole('button', { name: words.apply, exact: true }).click()
    await expect(bulk.getByRole('status').filter({ hasText: words.saved })).toHaveCount(51)
    expect(writes).toEqual(
      items.map((item) => ({
        labels_add: [LABEL],
        expected_revision: item.revision,
        id: item.work_item_id,
      })),
    )
    await test.info().attach('bulk selection evidence', {
      body: JSON.stringify({ countContrast, shown, writes: writes.length }),
      contentType: 'application/json',
    })
    const undos: unknown[] = []
    await page.route(EDIT_ROUTE, async (route) => {
      undos.push(route.request().postDataJSON())
      await route.fulfill({ json: savedItem(items[0], [], 3) })
    })
    await page.route('**/api/modules/planning/work-item?*', (route) => {
      const reference = new URL(route.request().url()).searchParams.get('reference') ?? ''
      const item = items.find((one) => one.reference === reference)
      if (!item) return route.fulfill({ status: 404, json: {} })
      const record = savedItem(item, [LABEL], item.revision + 1)
      return route.fulfill({
        json: itemAnswer(spaceScope, { reference, space_ref: spaceRef }, record),
      })
    })
    const first = review.filter({ hasText: 'MAIN-101' })
    const undo = { name: words.undo, exact: true }
    await first.getByRole('button', undo).click()
    await expect(first.getByRole('status')).toHaveText(words.undone)
    await expect(first.getByRole('button', undo)).toHaveCount(0)
    await expect(review.getByRole('button', undo)).toHaveCount(50)
    expect(undos).toEqual([
      expect.objectContaining({ id: identity(101), expected_revision: 2, labels_remove: [LABEL] }),
    ])
    await expectNoSilentClipping(page, 'bulk restore results', '[role="dialog"]')
  })
