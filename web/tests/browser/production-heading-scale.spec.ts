/**
 * A heading says its level before it is read (DESIGN.md, System rules): the type scale gives
 * each level one size and one weight in every module — the name of the screen or of the open
 * object, a section, a group in it and a block — so no heading is as strong as the one over it.
 * Three sizes hold the levels, so the weight parts a group from a block at one size.
 *
 * Each surface chose its headings' sizes on its own, and a drawer set its sections a step
 * smaller than a page: a card's section stood at a group's size with its day groups at the same
 * one under it, and in Diagnostics «Needs attention» stood at the size of the section over it.
 *
 * A section is named by its tab and nowhere else on the screen, so its strongest heading is a
 * section's, and its name is a heading for a screen reader alone.
 *
 * Memory has no screen of its own (its address opens Work); what it shows a person is the
 * card's Memory tab, measured here with the card.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { REVIEW_PROMPT, reviewFields } from '../support/reviewQuestion.ts'
import { installBackend } from './backend.ts'
import { boardRoute } from './boardPage.ts'
import { enableExecutionTab } from './executionFixtures.ts'
import { firstOnShow, openRequests } from './inboxPage.ts'
import { globalScope, spaceScope, workItemRef } from './planningFixtures.ts'
import { asked } from './questionBackend.ts'
import { openQuestion } from './questionPage.ts'
import { memoryRecord } from './served/cards.ts'
import { test } from './test.ts'
import { visibleWorkspace } from './workspacePage.ts'

/** The levels, from the top down. */
const LEVELS = ['module', 'section', 'group', 'block'] as const
type Level = (typeof LEVELS)[number]

/** The type style each level takes, by the token that names it. */
const TOKEN: Record<Level, string> = {
  module: '--font-title',
  section: '--font-heading',
  group: '--font-label',
  block: '--font-name',
}

/** A heading by what it is, the element its words are drawn in, and the level it heads. */
type Heading = [what: string, selector: string, level: Level]

const CARD = serializePlatformRoute({
  module_id: 'planning',
  scope: spaceScope,
  entity: planningWorkItemEntity(workItemRef),
})

const cardName: Heading = ["the card's name", '.drawer .drawer-frame-name', 'module']

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('valkama-locale', 'ru'))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1440, height: 900 })
})

/** How strong a heading is drawn: its size in pixels, then its weight. */
type Strength = [size: number, weight: number]

const atLeast = ([size, weight]: Strength, [over, overWeight]: Strength) =>
  size > over || (size === over && weight >= overWeight)

/**
 * Each heading in its level's style, and none as strong as a level above its own, on the
 * screen as it stands. Every heading named must be on screen, or nothing was measured.
 */
async function expectScale(page: Page, screen: string, headings: Heading[]) {
  const steps = await page.evaluate((tokens) => {
    const probe = document.body.appendChild(document.createElement('span'))
    const read = Object.entries(tokens).map(([level, token]) => {
      probe.style.font = `var(${token})`
      const { fontSize, fontWeight } = getComputedStyle(probe)
      return [level, [Number.parseFloat(fontSize), Number(fontWeight)]] as const
    })
    probe.remove()
    return Object.fromEntries(read)
  }, TOKEN)
  const read: { level: Level; strengths: Strength[]; what: string }[] = []
  for (const [what, selector, level] of headings) {
    const shown = page.locator(selector).filter({ visible: true })
    await expect(shown.first(), `${screen}: ${what} is on screen`).toBeVisible()
    const strengths = await shown.evaluateAll((nodes) =>
      nodes.map((node): [number, number] => {
        const { fontSize, fontWeight } = getComputedStyle(node)
        return [Number.parseFloat(fontSize), Number(fontWeight)]
      }),
    )
    read.push({ what, level, strengths })
  }
  const offStep = read.flatMap(({ what, level, strengths }) =>
    strengths
      .filter((strength) => String(strength) !== String(steps[level]))
      .map(
        (strength) =>
          `${what} ${strength.join('/')}, its level ${level} is ${steps[level]?.join('/')}`,
      ),
  )
  // Soft, so a heading off its step still has its neighbours compared below.
  expect.soft(offStep, `${screen}: off its level's step`).toEqual([])
  const rank = (level: Level) => LEVELS.indexOf(level)
  const notUnder = read.flatMap((lower) =>
    read
      .filter((upper) => rank(upper.level) < rank(lower.level))
      .flatMap((upper) =>
        lower.strengths
          .filter((strength) => upper.strengths.some((over) => atLeast(strength, over)))
          .map((strength) => `${lower.what} ${strength.join('/')} under ${upper.what}`),
      ),
  )
  expect(notUnder, `${screen}: a heading as strong as a level over it`).toEqual([])
}

test('the board names its columns as blocks', async ({ page }) => {
  await installBackend(page)
  await page.goto(boardRoute())
  await expect(page.locator('.work-item-board [data-reference]').first()).toBeVisible()
  await expectScale(page, 'the board', [
    ['a column head', '.work-item-column .column-name .state-label', 'block'],
  ])
})

test('the compact portfolio names itself in the tab and retains a semantic heading', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await installBackend(page)
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: globalScope }))
  await expect(page.locator('.portfolio-space').first()).toBeVisible()
  const heading = page.getByRole('heading', { level: 1 })
  const tab = page.getByRole('tab', { selected: true })
  await expect(tab).toBeInViewport()
  await expect(heading).toHaveText('Пространства')
  await expect(tab).toContainText('Пространства')
  await expect(heading).toHaveClass(/visually-hidden/u)
  await expect(page.locator('.context-bar')).toHaveCount(0)
  await page.goto(serializePlatformRoute({ module_id: 'settings', scope: spaceScope }))
  await expect(heading).toHaveText('Настройки')
  await expect(heading).toHaveClass(/visually-hidden/u)
})

for (const { module_id, name } of [
  { module_id: 'analytics', name: 'Аналитика' },
  { module_id: 'decisions', name: 'Решения агентов' },
  { module_id: 'volumes', name: 'Объёмы' },
  { module_id: 'settings', name: 'Настройки' },
] as const)
  test(`${module_id} says its name on its tab and draws it nowhere in its body`, async ({
    page,
  }) => {
    await installBackend(page)
    await page.goto(serializePlatformRoute({ module_id, scope: globalScope }))
    await expect(page.getByRole('tab', { selected: true }).first()).toContainText(name)
    const heading = page.getByRole('heading', { level: 1 })
    await expect(heading).toHaveText(name)
    await expect(heading).toHaveClass(/visually-hidden/u)
    const stage = visibleWorkspace(page)
    const head = stage.getByRole(module_id === 'settings' ? 'tablist' : 'radiogroup').first()
    await expect(head).toBeVisible()
    const drawn = await stage.evaluate(
      (panel, words) =>
        [...panel.querySelectorAll('*')].filter(
          (node) =>
            node.childElementCount === 0 &&
            node.textContent?.trim() === words &&
            !node.closest('.visually-hidden'),
        ).length,
      name,
    )
    expect(drawn).toBe(0)
  })

test("a card's sections, their groups and its Memory tab stand under the card's name", async ({
  page,
}) => {
  await enableExecutionTab(page)
  await installBackend(page, {
    closedWith: 'Готово и выпущено.',
    card: (item) => ({
      ...item,
      refs: [
        {
          kind: 'memory',
          value: memoryRecord.id,
          label: 'Release decision',
          author: 'writer',
          at: item.updated_at,
        },
      ],
    }),
  })
  await page.goto(CARD)
  const drawer = page.locator('.drawer')
  await expect(drawer.locator('.card-facts')).toBeVisible()
  await expect(drawer).toHaveCSS('transform', 'none')
  const tab = (name: string) => drawer.getByRole('tab', { name, exact: true })

  await expect(drawer.locator('.overview .section-header h3').first()).toHaveText('Описание')
  await expectScale(page, "the card's overview", [
    cardName,
    ['a section', '.drawer .overview .section-header h3', 'section'],
    ['the outcome', '.drawer .outcome-details .disclosure-summary', 'section'],
  ])

  await tab('Исполнение').click()
  await expect(drawer.locator('.executions h3')).toHaveText('Выполнения')
  await expectScale(page, "the card's executions", [
    cardName,
    ['the executions', '.drawer .executions h3', 'section'],
    ['a day of them', '.drawer .history-group h4', 'group'],
    ["an attempt's details", '.drawer .attempt-context .disclosure-summary', 'block'],
  ])

  await tab('Память').click()
  await expect(drawer.locator('.memory h3')).toHaveText(/Вложения из раздела «Связи»\s*1$/u)
  await expectScale(page, "the card's memory", [
    cardName,
    ['the memory', '.drawer .memory h3', 'section'],
  ])

  await tab('Связи').click()
  await expectScale(page, "the card's relations", [
    cardName,
    ['a section', '.drawer .relations .section-header h3', 'section'],
    ['a kind of link', '.drawer .relation-group .disclosure-summary', 'block'],
  ])
})

test("a question's groups stand under the card's discussion and in the questions' section", async ({
  page,
}) => {
  const { drawer, card } = await openQuestion(page, [
    asked({ prompt: REVIEW_PROMPT, fields: reviewFields, title: 'Проверка проверок' }),
  ])
  await expect(drawer.locator('.card-facts')).toBeVisible()
  await expect(card.locator('.request-group-title').first()).toBeVisible()
  await expectScale(page, "the card's discussion", [
    cardName,
    ['the discussion', '.drawer .discussion .section-header h3', 'section'],
    ["a question's group", '.drawer .request-group-title', 'group'],
  ])

  await page.keyboard.press('Escape')
  const section = await firstOnShow(await openRequests(page))
  await expect(section.locator('.request-group-title').first()).toBeVisible()
  await expectScale(page, 'the questions that wait', [
    ['a task asking', '.inbox .request-title', 'module'],
    ["a question's group", '.inbox .request-group-title', 'group'],
  ])
})

test('Settings and its Diagnostics step down from a section', async ({ page }) => {
  await installBackend(page)
  await page.goto(serializePlatformRoute({ module_id: 'settings', scope: spaceScope }))
  await expect(page.locator('.settings-group .section-heading').first()).toBeVisible()
  await expectScale(page, 'General', [
    ['a section', '.settings-group .section-heading', 'section'],
    ['a row', '.settings-row-label', 'group'],
  ])

  await page
    .getByRole('tablist', { name: 'Раздел настроек' })
    .getByRole('tab', { name: 'Диагностика' })
    .click()
  await expect(page.locator('.health-finding').first()).toBeVisible()
  await expect(page.locator('.health-passed-title').first()).toBeVisible()
  await expectScale(page, 'Diagnostics', [
    ['the diagnostics', '.installation-health .health-head .section-heading', 'section'],
    ['what needs attention', '.health-attention > .section-heading', 'group'],
    ['the passed checks', '.health-passed > .section-heading', 'group'],
    ['a passed level', '.health-passed-title', 'block'],
    ['a finding', '.health-finding-title', 'block'],
  ])
})

/**
 * The screen's outline as a screen reader walks it, from the module's name down: each heading by
 * its rank and words, and the heading it stands under, the nearest one before it of a higher rank.
 * The navigation's own headings stand apart, before the module's name.
 */
const outline = (page: Page) =>
  page.evaluate(() => {
    const ranked = '[data-section-name], .settings-page :is(h1, h2, h3, h4, h5, h6)'
    const headings = [...document.querySelectorAll(ranked)].map((heading) => ({
      rank: Number(heading.tagName.slice(1)),
      words: (heading.textContent ?? '').replaceAll(/\s+/gu, ' ').trim(),
    }))
    return headings.map((heading, index) => ({
      ...heading,
      under: headings
        .slice(0, index)
        .reverse()
        .find((before) => before.rank < heading.rank)?.words,
    }))
  })

/** The headings that skip a rank: a rank more than one under the heading before it. */
const skips = (headings: Awaited<ReturnType<typeof outline>>) =>
  headings
    .filter((heading, index) => heading.rank > (headings[index - 1]?.rank ?? 0) + 1)
    .map(({ rank, words }) => `h${rank} ${words}`)

test('Settings ranks its headings by their nesting, under the module name', async ({
  page,
}, info) => {
  await installBackend(page)
  await page.goto(serializePlatformRoute({ module_id: 'settings', scope: spaceScope }))
  await expect(page.locator('.settings-group .section-heading').first()).toBeVisible()
  const general = await outline(page)
  expect.soft(skips(general), 'General: no rank skipped').toEqual([])
  const groups = general.filter((heading) => heading.under === 'Настройки')
  // General has groups to rank: the visible group heading awaited above says so.
  expect
    .soft(groups, 'General: its groups stand right under the module name')
    .toHaveLength(await page.locator('.settings-group').count())

  await page
    .getByRole('tablist', { name: 'Раздел настроек' })
    .getByRole('tab', { name: 'Диагностика' })
    .click()
  await expect(page.locator('.health-finding').first()).toBeVisible()
  await expect(page.locator('.health-passed-title').first()).toBeVisible()
  const diagnostics = await outline(page)
  await info.attach('outline', {
    body: JSON.stringify({ general, diagnostics }, null, 2),
    contentType: 'application/json',
  })
  expect.soft(skips(diagnostics), 'Diagnostics: no rank skipped').toEqual([])
  const under = (words: string) => diagnostics.find((heading) => heading.words === words)?.under
  const title = await page.locator('.health-summary h2').textContent()
  const verdict = title?.replaceAll(/\s+/gu, ' ').trim() ?? ''
  expect(verdict).not.toBe('')
  expect.soft(under(verdict)).toBe('Настройки')
  expect.soft(under('Требует внимания')).toBe(verdict)
  // A passed level stands under the passed checks, not under what needs attention.
  const passed = await page.locator('.health-passed-title').allTextContents()
  expect(passed.length).toBeGreaterThan(0)
  for (const level of passed) expect.soft(under(level.trim()), level).toMatch(/^Успешные проверки/u)
})
