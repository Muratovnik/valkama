import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { openBoard, openList } from './boardPage.ts'
import { brief, identity, serveSpace, stateOf } from './longSpace.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { globalScope } from './planningFixtures.ts'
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
    sections: 'Sections',
    find: 'Find in the list',
    guide: 'Keyboard shortcuts',
    // One tab, and the navigation at the side with an edge to move.
    keysAway: ['Ctrl+K / ⌘K', 'Alt+Shift+↑ / Alt+Shift+↓', '← / →', 'Enter'],
    locale: 'en',
    next: 'Next match',
    previous: 'Previous match',
    search: 'Find a command or shortcut',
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
    sections: 'Разделы продукта',
    find: 'Поиск по списку',
    guide: 'Сочетания клавиш',
    // On a phone the navigation is a bar on top: it has no edge.
    keysAway: ['Ctrl+K / ⌘K', 'Alt+Shift+↑ / Alt+Shift+↓'],
    locale: 'ru',
    next: 'Следующее совпадение',
    previous: 'Предыдущее совпадение',
    search: 'Найти команду или сочетание клавиш',
    width: 390,
  },
] as const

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
  test(`Work commands at ${words.width}px in ${words.locale}: the help lists the keys of the view it is over`, async ({
    page,
  }) => {
    await start(page, words)
    const items = Array.from({ length: 51 }, (_, index) =>
      brief(101 + index, stateOf(1), { title: `Fixture task ${101 + index}`, revision: index + 1 }),
    )
    await serveSpace(page, items)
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
  })
