/**
 * The agents on a card, in the real app: a tab of their own that the card offers only
 * while it has some, a list grouped by the parent session its rows were started by, and news of an
 * agent reaching an open card through the stream it already has.
 */
import AxeBuilder from '@axe-core/playwright'
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { shot } from './boardPage.ts'
import { IN_VSCODE, openPlanFor } from './openSessionFixtures.ts'
import { nameIn, restOn } from './openSessionPage.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { blockedWorkItem, spaceScope, workItemRef } from './planningFixtures.ts'
import {
  agent,
  ENDED_PARENT,
  LIVE_PARENT,
  LONG_LABEL,
  NO_PARENT,
  PARENT_NAMES,
  rowsOf,
  twentySeven,
  underOneParent,
} from './served/agents.ts'
import { installStreamDouble } from './streamDouble.ts'
import { test } from './test.ts'
import { visibleCard } from './workspacePage.ts'

const CARD = serializePlatformRoute({
  module_id: 'planning',
  scope: spaceScope,
  entity: planningWorkItemEntity(workItemRef),
})

const tabs = (page: Page) => visibleCard(page).locator('.inspector-tabs').getByRole('tab')
const WITHOUT_AGENTS = ['Overview', 'Memory', 'Relations', 'History']

/** The card's Agents tab, chosen as a reader chooses it. */
async function openAgents(page: Page) {
  const tab = page.locator('.drawer .inspector-tabs').getByRole('tab', { name: /^Agents \d+$/u })
  await tab.click()
  await expect(tab).toHaveAttribute('aria-selected', 'true')
  return page.locator('.drawer .agents')
}

for (const width of [1440, 390]) {
  test(`a long list of agents stands whole on its tab at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 })
    const agents = Array.from({ length: 94 }, (_, index) => agent(index))
    await installBackend(page, { agents: () => agents, sessionNames: PARENT_NAMES })
    await page.goto(CARD)
    await expect(tabs(page).last()).toHaveText('Agents 94')

    const section = await openAgents(page)
    // Every row at once, in the order the read gives them, with no fold and no toggle.
    await expect(section.locator('.agent')).toHaveCount(94)
    await expect(section.locator('.agent').first()).toContainText(LONG_LABEL)
    // An agent's own name is the way into its conversation, whole however long.
    await expect(nameIn(section.locator('.agent-name').first())).toHaveText(LONG_LABEL)
    await expect(
      section.getByRole('listitem').filter({ hasText: 'ambiguous: the coordinator held 19 items' }),
    ).toHaveCount(94)
    await expect(section.getByRole('button', { name: /^Show /u })).toHaveCount(0)
    // The tab names it and counts it; nothing under the tab says it again.
    await expect(section.getByRole('heading')).toHaveCount(0)
    await expect(section.locator('.section-header-count')).toHaveCount(0)
    await expectNoSilentClipping(page, `agents at ${width}px`)
    // The dot between two facts is drawing: a screen reader says the facts, not it.
    expect(await section.locator('.agent').first().ariaSnapshot()).not.toContain('·')
    const results = await new AxeBuilder({ page })
      .include('.drawer .agents')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze()
    expect(results.violations.map((violation) => violation.id)).toEqual([])
    await page.screenshot(shot(info, `agents-tab-${width}.png`))
  })

  for (const closed of [false, true]) {
    test(`Overview says nothing of the agents on ${closed ? 'a closed' : 'an open'} item at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 })
      const agents = twentySeven()
      await installBackend(page, {
        agents: () => agents,
        closedWith: closed ? 'The export carries no label.' : undefined,
      })
      await page.goto(CARD)
      const drawer = page.locator('.drawer')
      await expect(drawer.locator('.overview')).toBeVisible()
      await expect(drawer.locator('.agents')).toHaveCount(0)
      await expect(drawer.locator('.overview')).not.toContainText(LONG_LABEL)
      await expect(tabs(page).last()).toHaveText('Agents 27')
      const section = await openAgents(page)
      await expect(section.locator('.agent')).toHaveCount(27)
    })
  }
}

test('a parent stands once, over its rows, and its card opens it', async ({ page }) => {
  const agents = rowsOf(LIVE_PARENT, LIVE_PARENT, LIVE_PARENT)
  await installBackend(page, {
    agents: () => agents,
    openPlan: openPlanFor,
    sessionNames: PARENT_NAMES,
  })
  await page.goto(CARD)
  const section = await openAgents(page)
  await expect(section.locator('.agent')).toHaveCount(3)
  await expect(section.locator('.agent-group')).toHaveCount(1)
  const head = section.locator('.agent-group-head')
  await expect(nameIn(head)).toHaveText('Review notes')
  await expect(section.locator('.agent').filter({ hasText: 'Review notes' })).toHaveCount(0)
  const below = await section.evaluate((node) => {
    const parent = node.querySelector('.agent-group-head')?.getBoundingClientRect()
    const row = node.querySelector('.agent')?.getBoundingClientRect()
    return (row?.top ?? 0) - (parent?.bottom ?? 0)
  })
  expect(below).toBeGreaterThan(0)
  const parent = await restOn(head, IN_VSCODE)
  await expect(parent.getByRole('button', { name: /^Open in VS Code/u })).toBeVisible()
  await nameIn(head).click()
  await expect(page.locator('.transcript-pages')).toBeVisible()
})

test('rows of two parents stand under two heads, the parent of the newest first', async ({
  page,
}) => {
  const agents = rowsOf(ENDED_PARENT, LIVE_PARENT, ENDED_PARENT)
  await installBackend(page, { agents: () => agents, sessionNames: PARENT_NAMES })
  await page.goto(CARD)
  const section = await openAgents(page)
  const groups = section.locator('.agent-group')
  await expect(groups).toHaveCount(2)
  await expect(groups.first().locator('.agent')).toHaveCount(2)
  await expect(groups.first().locator('.agent').first()).toContainText('Agent number 0')
  await expect(groups.first().locator('.agent').nth(1)).toContainText('Agent number 2')
  await expect(groups.nth(1).locator('.agent')).toHaveCount(1)
  // Each head says whose rows it is over, by the name its conversation goes by.
  await expect(groups.locator('.agent-group-head .session-link')).toHaveText([
    'First draft',
    'Review notes',
  ])
})

test('rows of a parent nothing is known of have nothing to press over them, and their facts stay', async ({
  page,
}) => {
  const agents = [agent(0, { executor: NO_PARENT })]
  await installBackend(page, { agents: () => agents })
  await page.goto(CARD)
  const section = await openAgents(page)
  await expect(section.locator('.agent')).toHaveCount(1)
  await expect(section.locator('.agent-group-head')).toHaveText(/^Session/u)
  await expect(section.locator('.agent-group-head').getByRole('button')).toHaveCount(0)
  await expect(section.getByRole('listitem')).toContainText(
    'ambiguous: the coordinator held 19 items',
  )
})

test('only uncertain participants show their individual coordinator counts', async ({ page }) => {
  const agents = underOneParent()
  await installBackend(page, { agents: () => agents, openPlan: openPlanFor })
  await page.goto(CARD)
  const section = await openAgents(page)
  await expect(section.locator('.agent-group')).toHaveCount(1)
  const rows = section.getByRole('listitem')
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(0)).toContainText('ambiguous: the coordinator held 13 items')
  await expect(rows.nth(1)).toContainText('ambiguous: the coordinator held 19 items')
  await expect(rows.nth(2)).toContainText('wrote to this item')
  await expect(rows.nth(2)).not.toContainText('ambiguous')
})

test('with no agents the card offers no tab', async ({ page }) => {
  await installBackend(page)
  await page.goto(CARD)
  await expect(page.locator('.drawer .overview')).toBeVisible()
  await expect(page.locator('.drawer .agents')).toHaveCount(0)
  await expect(tabs(page)).toHaveText(WITHOUT_AGENTS)
})

test('with agents the tab stands last and the arrows reach it with no gap', async ({ page }) => {
  const agents = [agent(0)]
  await installBackend(page, { agents: () => agents })
  await page.goto(CARD)
  await expect(tabs(page)).toHaveText([...WITHOUT_AGENTS, 'Analytics', 'Agents 1'])
  // A screen reader hears the name and the number as one phrase.
  await expect(page.getByRole('tab', { name: 'Agents 1', exact: true })).toBeVisible()
  const panel = page.locator('.drawer .inspector-panel')
  await tabs(page).first().focus()
  for (const reached of [1, 2, 3, 4, 5]) {
    await page.keyboard.press('ArrowRight')
    await expect(tabs(page).nth(reached)).toBeFocused()
    await expect(tabs(page).nth(reached)).toHaveAttribute('aria-selected', 'true')
    await expect(panel).toHaveAttribute(
      'aria-labelledby',
      (await tabs(page).nth(reached).getAttribute('id')) ?? '',
    )
  }
  await page.keyboard.press('ArrowRight')
  await expect(tabs(page).first()).toBeFocused()
  await page.keyboard.press('ArrowLeft')
  await expect(page.locator('.drawer .agents .agent')).toHaveCount(1)
})

test('a card that stops offering the tab steps to Overview on the read that says so', async ({
  page,
}) => {
  const agents = [agent(0)]
  await installBackend(page, { agents: () => agents })
  const stream = await installStreamDouble(page)
  await page.goto(CARD)
  await openAgents(page)
  agents.length = 0
  await stream.signal('agents')
  await expect(tabs(page)).toHaveText(WITHOUT_AGENTS)
  await expect(tabs(page).first()).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.drawer .overview')).toBeVisible()
  await expect(page.locator('.drawer .agents')).toHaveCount(0)
})

/**
 * A card left from its Agents tab, with the section as it stands, for the one it waits on, which
 * has no agents. Coming back is what `then` decides.
 */
async function leftFromTheTab(page: Page, then: { agentsOnReturn: number }) {
  let left = false
  const agents = [agent(0)]
  await installBackend(page, {
    agents: () => (left ? agents.slice(0, then.agentsOnReturn) : agents),
    card: (read) => (read.reference === blockedWorkItem.reference ? { ...read, agents: [] } : read),
  })
  const stream = await installStreamDouble(page)
  await page.goto(CARD)
  await openAgents(page)
  const drawer = visibleCard(page)
  await drawer.locator('[data-hindrance="link"]').getByRole('link').first().click()
  await expect(drawer.locator('.head-reference')).toHaveText(blockedWorkItem.reference)
  left = true
  return { drawer, stream }
}

test('another card opens on Overview, and one with no agents offers no tab', async ({ page }) => {
  const { drawer } = await leftFromTheTab(page, { agentsOnReturn: 1 })
  await expect(tabs(page)).toHaveText(WITHOUT_AGENTS)
  await expect(tabs(page).first()).toHaveAttribute('aria-selected', 'true')
  await expect(drawer.locator('.overview')).toBeVisible()
  await expect(drawer.locator('.inspector-panel')).toHaveAttribute(
    'aria-labelledby',
    (await tabs(page).first().getAttribute('id')) ?? '',
  )
})

test('Closing a linked card returns to the Agents tab the source was left on', async ({ page }) => {
  const { drawer } = await leftFromTheTab(page, { agentsOnReturn: 1 })
  await page.keyboard.press('Escape')
  await expect(drawer.locator('.head-reference')).toHaveText(workItemRef.reference)
  await expect(tabs(page).last()).toHaveText('Agents 1')
  await expect(tabs(page).last()).toHaveAttribute('aria-selected', 'true')
  await expect(drawer.locator('.agents .agent')).toHaveCount(1)
})

test('Closing a linked card after the source lost its agents returns to Overview', async ({
  page,
}) => {
  const { drawer, stream } = await leftFromTheTab(page, { agentsOnReturn: 0 })
  await stream.signal('agents')
  await page.keyboard.press('Escape')
  await expect(drawer.locator('.head-reference')).toHaveText(workItemRef.reference)
  await expect(tabs(page)).toHaveText(WITHOUT_AGENTS)
  await expect(tabs(page).first()).toHaveAttribute('aria-selected', 'true')
  await expect(drawer.locator('.overview')).toBeVisible()
})

test('news of an agent reaches an open card, with no frame of the model and no poll', async ({
  page,
}) => {
  const agents = [agent(0)]
  await installBackend(page, { agents: () => agents })
  const stream = await installStreamDouble(page)
  await page.clock.install()
  await page.goto(CARD)
  const section = await openAgents(page)
  await expect(section.locator('.agent')).toHaveCount(1)

  const reads: string[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    // The names of the sessions on show are asked for as they are drawn, apart from the news.
    if (pathname === '/api/planning/sessions') return
    if (pathname === '/api/modules/planning/work-item' || pathname.startsWith('/api/planning'))
      reads.push(pathname)
  })
  await page.clock.fastForward('05:00')
  expect(reads).toEqual([])

  agents.unshift(agent(1, { label: 'Started just now' }))
  await stream.signal('agents')
  await expect(section.locator('.agent').first()).toContainText('Started just now')
  await expect(tabs(page).last()).toHaveText('Agents 2')
  // The record, and whatever the numbers of the work read: the chain and the space stay as they are.
  expect(reads.filter((path) => !path.endsWith('/usage'))).toEqual([
    '/api/modules/planning/work-item',
  ])
})
