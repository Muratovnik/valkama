import { expect } from '@playwright/test'
import type { Page, Route } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { answerFilePlans, noticeOf } from './documentEditorPlan.ts'
import { openPage } from './documentPageSurface.ts'
import { requestedShot } from './keptShots.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { copiedTexts } from './pageClipboard.ts'
import { globalScope, spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'

test('Russian production shell localizes Settings without runtime failures', async ({ page }) => {
  const failures: string[] = []
  page.on('pageerror', (error) => failures.push(`page: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error') failures.push(`console: ${message.text()}`)
  })
  page.on('requestfailed', (request) => {
    failures.push(`request: ${request.method()} ${request.url()}`)
  })

  await installBackend(page)
  await page.goto(serializePlatformRoute({ module_id: 'settings', scope: spaceScope }))

  await expect(page.getByRole('heading', { level: 1, name: 'Настройки' })).toBeVisible()
  const sections = page.getByRole('tablist', { name: 'Раздел настроек' })
  for (const width of [1440, 1024, 816, 360]) {
    await page.setViewportSize({ width, height: 900 })
    await sections.getByRole('tab', { name: 'Общие' }).click()
    await expect(
      page.getByRole('heading', { name: 'Открытие сессий и файлов', exact: true }),
    ).toBeVisible()
    await expectNoSilentClipping(page, `Russian Settings General at ${width}px`)

    await expect(sections.getByRole('tab')).toHaveText(['Общие', 'Участие', 'Диагностика'])
    await expect(page.getByRole('heading', { name: 'Интеграции', exact: true })).toHaveCount(0)

    await sections.getByRole('tab', { name: 'Диагностика' }).click()
    const diagnostics = page.getByRole('region', { name: 'Диагностика установки', exact: true })
    await expect(
      diagnostics.getByRole('heading', {
        level: 2,
        name: 'Установка требует вмешательства',
        exact: true,
      }),
    ).toBeVisible()
    await expect(
      diagnostics.getByRole('heading', { level: 3, name: 'Требует внимания', exact: true }),
    ).toBeVisible()
    await expectNoSilentClipping(page, `Russian Settings Diagnostics at ${width}px`)
  }
  expect(failures).toEqual([])
})

test('Russian Settings names the task type colours and each colour field by its type', async ({
  page,
}) => {
  await installBackend(page)
  await page.goto(serializePlatformRoute({ module_id: 'settings', scope: spaceScope }))
  await expect(page.getByRole('heading', { name: 'Цвета типов задач', exact: true })).toBeVisible()
  for (const word of ['Дефект', 'Цель и этап', 'Улучшение', 'Задача'])
    await expect(page.getByLabel(`Цвет типа «${word}»`, { exact: true })).toBeVisible()
  const reset = page.getByRole('button', { name: 'Сбросить все цвета', exact: true })
  await expect(reset).toHaveCount(0)
  const task = page.getByLabel('Цвет типа «Задача»', { exact: true })
  const initial = await task.inputValue()
  await task.fill('#102030')
  await expect(reset).toBeEnabled()
  await reset.click()
  await expect(task).toHaveValue(initial)
  await expect(reset).toHaveCount(0)
})

test('Russian «All spaces» names an empty space with no projects in Russian', async ({ page }) => {
  await installBackend(page, { includeEmptySpace: true })
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: globalScope }))

  const space = page.locator('.portfolio-space').filter({ hasText: 'New space' })
  await expect(space.locator('.space-count')).toHaveText('Задач: 0')
  await expect(space.locator('.projects-names')).toHaveText('Проектов нет')
  await expect(space.getByRole('button', { name: 'Открыть пространство' })).toBeVisible()
  await expect(page.locator('.operating-scope [role="combobox"]')).toContainText('Все пространства')
})

/** The vertical extent of each control in the bar's first row that is drawn. */
async function toolBoxes(page: Page) {
  return page.locator('.workspace-tools > *').evaluateAll((elements) =>
    elements
      .filter((element) => (element as HTMLElement).offsetParent !== null)
      .map((element) => {
        const box = element.getBoundingClientRect()
        return { top: box.top, bottom: box.bottom }
      }),
  )
}

/** Whether every box shares one line: each starts above where every other ends. */
function oneLine(boxes: { bottom: number; top: number }[]) {
  return Math.max(...boxes.map((box) => box.top)) < Math.min(...boxes.map((box) => box.bottom))
}

/** The room the filter's text has, and what stands where in the bar. */
async function barAt(page: Page) {
  return page.evaluate(() => {
    const box = (selector: string) => document.querySelector(selector)?.getBoundingClientRect()
    // Its word where the row has room, its sign alone on a phone: the one drawn.
    const menu = [...document.querySelectorAll<HTMLElement>('.view-menu .menu-trigger')].find(
      (trigger) => trigger.checkVisibility(),
    )
    return {
      field: box('.filter-box')?.width ?? 0,
      fieldTop: box('.filter-box')?.top ?? 0,
      menuTop: menu?.getBoundingClientRect().top ?? 0,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      name: menu?.getAttribute('aria-label') || menu?.textContent?.trim() || '',
      // The width the bar's rules read: the module stage's, its container.
      stage: box('.module-stage')?.width ?? 0,
      word: menu?.textContent?.trim() ?? '',
      // A sign's reach stands past its box and is no cut word, so only a word is read.
      cut: menu?.textContent?.trim() ? menu.scrollWidth - menu.clientWidth : 0,
    }
  })
}

// The field never holds less than a phone gives it, which is what its short hint
// is sized for, and the view's menu keeps its whole word on the row beside it: the
// grouping it holds once rode the counts' line where the row had no room for it.
for (const width of [1440, 1260, 1024, 996, 990, 900, 888, 880, 820, 760, 700, 690, 680, 390]) {
  test(`the Russian view menu keeps its word on the row beside a field that works at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 })
    await installBackend(page)
    await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
    await expect(page.locator('.work-item-tile').first()).toBeVisible()
    const bar = await barAt(page)
    expect(bar.name, 'the menu is named').toBe('Вид')
    // Its word on the row where the row has room; on a phone its sign alone, so the
    // field keeps the room it needs.
    expect(bar.word, 'the word is drawn where there is room').toBe(bar.stage > 624 ? 'Вид' : '')
    expect(bar.cut, 'the word is whole').toBeLessThanOrEqual(0)
    expect(bar.field, 'the field is usable').toBeGreaterThanOrEqual(100)
    expect(bar.overflow, 'the page does not scroll sideways').toBe(0)
    expect(bar.menuTop, 'the menu stands on the row').toBe(bar.fieldTop)
  })
}

test('every order of the Russian phone list has its whole name', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await installBackend(page)
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      state: { view: 'list' },
    }),
  )
  const head = page.locator('.work-item-list thead')
  const choice = head.getByRole('combobox', { name: 'Сортировать по' })
  // The list opens in the queue's order, which no column names, so the choice names
  // none of them.
  await expect(choice).toHaveText('Порядок')
  // How much of the name a shown choice cuts. A choice with no room for a name beside the
  // title's sort is bare: the name is its hint and the value read out, never cut on screen.
  const cut = () =>
    choice.evaluate((trigger) => {
      const title = trigger.querySelector('.choice-title') as HTMLElement
      const shown = !trigger.closest('.choice-select')?.classList.contains('bare')
      return Number(shown) * (title.scrollWidth - title.clientWidth)
    })
  expect(await cut(), 'the order the list opens on is whole').toBeLessThanOrEqual(0)
  for (const order of ['Состояние', 'Приоритет', 'Исполнитель', 'Условия', 'Обновлено']) {
    await choice.click()
    await page.getByRole('option', { name: order, exact: true }).click()
    await expect(choice).toHaveText(order)
    expect(await cut(), `${order} is whole`).toBeLessThanOrEqual(0)
  }
  // Where the head has the room it stays on one line with the title's sort.
  await page.setViewportSize({ width: 430, height: 844 })
  const sort = await head.getByRole('button', { name: 'Название', exact: true }).boundingBox()
  const box = await choice.boundingBox()
  expect(box?.y ?? Infinity).toBeLessThan((sort?.y ?? 0) + (sort?.height ?? 0))
})

test('Russian Work bar keeps its controls on one row, and the former presets are filters of its menu', async ({
  page,
}) => {
  await installBackend(page)
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
  await expect(page.locator('.work-item-tile').first()).toBeVisible()
  const conditions = page.getByRole('group', { name: 'Фильтры' })
  const field = page.getByRole('combobox', { name: 'Фильтр работы' })

  for (const [width, height] of [
    [1440, 900],
    [1024, 768],
  ]) {
    await page.setViewportSize({ width, height })
    await expect(page.getByRole('button', { name: 'Вид', exact: true })).toBeVisible()
    for (const gone of [
      'Можно брать',
      'Назначено',
      'По эпикам',
      'По цели',
      'Группировать доску по эпикам',
    ])
      await expect(page.getByRole('button', { name: gone, exact: true })).toHaveCount(0)
    expect(oneLine(await toolBoxes(page)), `one row at ${width}px`).toBe(true)
    // One row of controls, one line of state.
    const head = await page.locator('.workspace-head').boundingBox()
    expect(head?.height ?? Infinity, `bar height at ${width}px`).toBeLessThanOrEqual(84)
    await expect(page.locator('.workspace-figures')).toContainText('открыт')
    await expectNoSilentClipping(page, `Russian Work bar at ${width}px`)
  }
  // The conditions are the menu's first group, at every width.
  await expect(conditions).toHaveCount(0)
  await field.click()
  await expect(conditions).toBeVisible()
  await expect(conditions.getByRole('option')).toHaveText([
    'Можно брать',
    /^Есть исполнитель/u,
    'Ждёт моего ответа',
    'Ждёт разбора',
    'Из другого пространства',
    'Закрыто за период',
  ])
  await page.keyboard.press('Escape')
  await field.click()
  // The menu opens on the facets; a state is a step further in.
  await page.getByRole('option', { name: 'Состояние', exact: true }).click()
  await page.getByRole('option', { name: 'В работе' }).click()
  await page.keyboard.press('Escape')
  await expect(page.locator('.workspace-chips .filter-chip')).toHaveText(['Состояние: В работе'])

  await page.setViewportSize({ width: 390, height: 844 })
  const stage = await page.locator('.workspace-stage').boundingBox()
  expect(844 - (stage?.y ?? 844), 'the work gets most of the window').toBeGreaterThan(844 / 2)
  await expectNoSilentClipping(page, 'Russian Work bar at 390px')
})

/**
 * The context bar names the module once and says nothing else about it. A line
 * under the name that describes what the module is tells the reader what the
 * rail and the screen already show, and it took a second row of the header for it.
 */
test('the context bar names each module and adds no introductory copy', async ({ page }) => {
  await installBackend(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  for (const [module, name, scope] of [
    ['planning', 'Работа', globalScope],
    ['settings', 'Настройки', spaceScope],
  ] as const) {
    await page.goto(serializePlatformRoute({ module_id: module, scope }))
    const title = page.locator('.context-title')
    await expect(title.getByRole('heading', { level: 1, name })).toBeVisible()
    await expect(title).toHaveText(name)
  }
})

/**
 * A failed read says what failed, and a technical code only when there is one.
 * The planning read and its stream failing together once left the panel
 * reading «технический код: » with nothing after it. A server-side failure with
 * no error envelope once read «технический код: unavailable», a raw word for the
 * operator; it now reads the local service sentence.
 */
for (const [shape, fail, reason] of [
  [
    'an empty 500',
    (route: Route) => route.fulfill({ status: 500, body: '' }),
    'Локальный сервис не завершил запрос.',
  ],
  [
    'a dropped connection',
    (route: Route) => route.abort('connectionreset'),
    'Нет связи с локальным сервисом. Повторите, когда связь вернётся.',
  ],
] as const) {
  for (const width of [1440, 390]) {
    test(`a failed Work read after ${shape} names its cause and no technical code at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 })
      await installBackend(page)
      await page.route('**/api/planning?*', fail)
      await page.route('**/api/events?*', (route) => route.abort('failed'))
      await page.goto(
        serializePlatformRoute({
          module_id: 'planning',
          scope: spaceScope,
          state: { view: 'list' },
        }),
      )
      const panel = page.locator('.platform-state-panel')
      await expect(
        panel.getByRole('heading', { name: 'Не удалось загрузить представление' }),
      ).toBeVisible()
      await expect(panel.getByRole('button', { name: 'Повторить' })).toBeVisible()
      await expect(panel).toContainText(reason)
      await expect(panel).not.toContainText(/код:\s*\)/u)
      await expect(panel).not.toContainText('unavailable')
      await expect(panel).not.toContainText('{code}')
    })
  }
}

for (const width of [1280, 390]) {
  test(`a Russian document's head opens it in the editor, and says why it could not at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 })
    await openPage(page, 'docs/plan.md', '#kb:a7f3')
    await answerFilePlans(page, true)
    const editor = page.getByRole('button', { name: 'Открыть в VS Code', exact: true })
    await expect(editor).toHaveAttribute(
      'data-tooltip',
      'Открыть этот файл в VS Code на строке, которую вы читаете',
    )
    await editor.click()
    await expect(noticeOf(page)).toHaveText('Там ничего нет. Путь скопирован')
    expect(await copiedTexts(page)).toEqual(['docs/plan.md'])
    await expectNoSilentClipping(page, `Russian document page at ${width}px`)
    await requestedShot(page, `doc-${width}-ru`)
  })
}
