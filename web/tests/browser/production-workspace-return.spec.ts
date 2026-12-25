/**
 * Where the reader comes back to. The oracle is DESIGN.md («The workspace keeps…»): opening a
 * tab is a step of the history, so Back returns to the section, its tab, its filter and its place,
 * from another section and from a conversation alike, and a refresh keeps the open tabs with all
 * four. The sections are the module registry's own: a module added there has to say here how a
 * reader leaves a mark in it, or this file does not type-check.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import type { ModuleId, PlatformRendererModuleId } from '@/shared/api/platformModuleContract.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { moduleRegistrations } from '../support/moduleRegistrations.ts'
import { requestsRow, requestsSection, showQuestion } from './inboxPage.ts'
import { requestedShot } from './keptShots.ts'
import type { LiveStreams } from './liveWorkPage.ts'
import { globalScope } from './planningFixtures.ts'
import {
  choose,
  chooseInList,
  CONVERSATION,
  destination,
  FOLDER,
  openConversation,
  openTabs,
  place,
  scrollSome,
  serveSections,
  SESSION,
} from './returnPage.ts'
import { serveSessionNames } from './sessionNamesRoute.ts'
import { test } from './test.ts'
import { chooseScope, firstSpace, SECOND_KEY, SECOND_TITLE } from './twoSpaces.ts'
import { visibleWorkspace } from './workspacePage.ts'

/** What a reader leaves chosen in a report: its period, and its group or section. */
const CHOICES = {
  analytics: (page: Page) => choose(page, 'Past 4 weeks'),
  decisions: async (page: Page) => {
    await choose(page, 'Past 4 weeks')
    await chooseInList(page, 'Which decisions', /^Assigned/u)
  },
  volumes: async (page: Page) => {
    await choose(page, 'Past 4 weeks')
    await choose(page, 'Outside goals')
  },
}

/**
 * What a reader leaves chosen in every section. One the rail does not list says so, and the first
 * test holds it to that.
 */
const MARKS: Record<
  PlatformRendererModuleId | 'memory',
  ((page: Page) => Promise<void>) | 'unlisted' | null
> = {
  ...CHOICES,
  // The spaces' overview has no choice of its own: its tab and its place are all of it.
  planning: null,
  memory: 'unlisted',
  requests: async (page) => {
    await showQuestion(visibleWorkspace(page), 'What of part 3?')
  },
  settings: async (page) => {
    const section = visibleWorkspace(page).getByRole('tab', { name: 'Diagnostics' })
    await section.click()
    await expect(section).toHaveAttribute('aria-selected', 'true')
  },
}

const sections = moduleRegistrations().flatMap(({ manifest: { module_id } }) => {
  const mark = MARKS[module_id as keyof typeof MARKS]
  return mark === 'unlisted' ? [] : [{ module: module_id, mark }]
})

test('every section the rail lists is walked below', async ({ page }) => {
  await serveSections(page)
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: globalScope }))
  await expect(destination(page, 'planning')).toBeVisible()
  // «Needs my answer» stands over the list of sections, in a row of its own.
  await expect(destination(page, 'requests')).toBeVisible()
  await expect(page.locator('.nav-item')).toHaveCount(sections.length - 1)
})

/**
 * Leave a marked place for another section and for a conversation, coming Back each time, and
 * then refresh it: the reader stands where they were.
 */
async function comesBack(
  page: Page,
  { streams, elsewhere }: { elsewhere: ModuleId; streams: LiveStreams },
) {
  await expect.poll(() => scrollSome(page)).toBe(true)
  const left = await place(page)
  expect(left.scrolled).toEqual([60])

  await destination(page, elsewhere).click()
  await expect(destination(page, elsewhere)).toHaveAttribute('aria-current', 'page')
  await page.goBack()
  await expect.poll(() => place(page)).toEqual(left)

  await openConversation(page, streams)
  await page.goBack()
  await expect.poll(() => place(page)).toEqual(left)
  const open = await openTabs(page).allTextContents()

  await page.reload()
  await expect(openTabs(page)).toHaveText(open)
  await expect.poll(() => place(page)).toEqual(left)
}

for (const [index, { module, mark }] of sections.entries()) {
  test(`${module}: Back and a refresh return to the same tab, choice and place`, async ({
    page,
  }) => {
    const elsewhere = sections[(index + 1) % sections.length]?.module ?? module
    await page.setViewportSize({ width: 1280, height: 520 })
    const streams = await serveSections(page)
    await page.goto(serializePlatformRoute({ module_id: elsewhere, scope: globalScope }))
    await expect(destination(page, elsewhere)).toHaveAttribute('aria-current', 'page')
    await destination(page, module).click()
    await expect(destination(page, module)).toHaveAttribute('aria-current', 'page')
    await mark?.(page)
    await comesBack(page, { streams, elsewhere })
  })
}

test('a space’s own list comes back under its filter and at its place', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 300 })
  const streams = await serveSections(page)
  const filtered = firstSpace({ view: 'list', query: 'MAIN' })
  await page.goto(filtered)
  await comesBack(page, { streams, elsewhere: 'analytics' })
  await expect(page).toHaveURL(filtered)
})

test('an address returned to does not take the place left at another one', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 300 })
  await serveSections(page)
  const whole = firstSpace({ view: 'list' })
  await page.goto(whole)
  await page.goto(firstSpace({ view: 'list', query: 'MAIN' }))
  await expect.poll(() => scrollSome(page)).toBe(true)
  await page.goBack()
  await expect(page).toHaveURL(whole)
  // A place comes back as the reads fill the tab, so it has every frame it could come back in.
  await expect.poll(() => scrollSome(page)).toBe(true)
  await visibleWorkspace(page).evaluate((panel) => {
    for (const node of panel.querySelectorAll('*')) node.scrollTop = 0
  })
  await page.evaluate(async () => {
    for (let left = 40; left > 0; left--) await new Promise(requestAnimationFrame)
  })
  const { scrolled } = await place(page)
  expect(scrolled).toEqual([])
})

// Left on the tab that was on show before the step, the keys closed a tab the reader no longer saw.
test('Back takes the keyboard along the strip to the tab it returns to', async ({ page }) => {
  await serveSections(page)
  await page.goto(firstSpace({ view: 'list' }))
  await visibleWorkspace(page).locator('.list-open').first().press('Enter')
  const card = page.locator('[data-workspace-panel]:has([data-workspace-card]):visible')
  await expect(card.locator('.card-facts')).toBeVisible()
  const shown = openTabs(page).and(page.locator('[aria-selected="true"]'))
  await shown.press('Delete')
  await expect(card).toHaveCount(0)
  await shown.focus()
  await page.goBack()
  await expect(card.locator('.card-facts')).toBeVisible()
  await expect(shown).toBeFocused()
})

test('a conversation survives a refresh and comes back by Forward, or by Back once closed', async ({
  page,
}) => {
  const streams = await serveSections(page)
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: globalScope }))
  await destination(page, 'analytics').click()
  await expect(destination(page, 'analytics')).toHaveAttribute('aria-current', 'page')
  await openConversation(page, streams)
  const feed = page.locator('.transcript-feed')
  const shown = openTabs(page).and(page.locator('[aria-selected="true"]'))

  await page.reload()
  await expect(feed).toBeVisible()
  await expect(shown).toHaveAccessibleName(CONVERSATION)
  await expect(openTabs(page)).toHaveCount(3)

  await page.goBack()
  await expect(feed).toBeHidden()
  await expect(shown).toHaveAccessibleName('Analytics')
  await page.goForward()
  await expect(feed).toBeVisible()

  await shown.press('Delete')
  await expect(openTabs(page)).toHaveCount(2)
  await page.goBack()
  await expect(feed).toBeVisible()
  await expect(shown).toHaveAccessibleName(CONVERSATION)
})

test('a session’s number reaches no address, page title or request for a page', async ({
  page,
}) => {
  const kept: string[] = []
  await page.exposeFunction('keepAddress', (address: string) => kept.push(address))
  await page.addInitScript(() => {
    const keep = (window as unknown as { keepAddress: (address: string) => void }).keepAddress
    for (const name of ['pushState', 'replaceState'] as const) {
      const original = history[name].bind(history)
      history[name] = (state, unused, url) => {
        original(state, unused, url)
        keep(`${location.href} ${document.title}`)
      }
    }
    addEventListener('DOMContentLoaded', () => {
      new MutationObserver(() => keep(document.title)).observe(document.head, {
        subtree: true,
        childList: true,
        characterData: true,
      })
    })
  })
  page.on('request', (request) => {
    if (request.resourceType() === 'document') kept.push(request.url())
  })
  const streams = await serveSections(page)
  await page.goto(firstSpace())
  // A conversation nobody named goes by its folder on its row, its tab and the page's title.
  const start = SESSION.slice(0, 8)
  await serveSessionNames(page, [])
  await openConversation(page, streams, null)
  await expect(openTabs(page).last()).toHaveAccessibleName(FOLDER)
  await expect(page).toHaveTitle(new RegExp(`${FOLDER} · Valkama$`, 'u'))
  await page.reload()
  await expect(page.locator('.transcript-feed')).toBeVisible()
  await page.goBack()
  await expect(page.locator('.transcript-feed')).toBeHidden()
  expect(kept.length).toBeGreaterThan(4)
  expect(kept.filter((one) => one.includes(start))).toEqual([])
})

for (const module of ['analytics', 'decisions', 'volumes'] as const) {
  test(`${module}: another space opens in the same tab and keeps what is chosen`, async ({
    page,
  }) => {
    await serveSections(page)
    await page.goto(serializePlatformRoute({ module_id: module, scope: globalScope }))
    await CHOICES[module](page)
    // The groups of decisions say how many each holds, which another space changes.
    const panel = visibleWorkspace(page)
    const chosen = panel.getByRole('radio', { checked: true }).or(panel.getByRole('combobox'))
    const names = async () => {
      const said = await chosen.allTextContents()
      return said.map((name) => name.replaceAll(/[\d,…–—-]+$/gu, '').trim())
    }
    const choices = await names()
    expect(choices.length).toBeGreaterThan(0)
    await expect(openTabs(page)).toHaveCount(1)
    const before = await openTabs(page).allTextContents()

    await chooseScope(page, SECOND_TITLE)
    await expect(page).toHaveURL(new RegExp(`/modules/${module}/space/.*/${SECOND_KEY}`, 'u'))
    await expect(openTabs(page)).toHaveCount(1)
    await expect(openTabs(page)).toContainText(SECOND_KEY)
    await expect.poll(names).toEqual(choices)

    await page.goBack()
    await expect(page).toHaveURL(new RegExp(`/modules/${module}/global`, 'u'))
    await expect(openTabs(page)).toHaveText(before)
  })
}

test('each window keeps its own tabs', async ({ page, context }) => {
  await serveSections(page)
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: globalScope }))
  await destination(page, 'settings').click()
  await expect(openTabs(page)).toHaveCount(2)
  const other = await context.newPage()
  await serveSections(other)
  await other.goto(serializePlatformRoute({ module_id: 'volumes', scope: globalScope }))
  await expect(openTabs(other)).toHaveCount(1)
  await expect(openTabs(other)).toHaveAccessibleName('Volumes')
  await page.reload()
  await expect(openTabs(page)).toHaveCount(2)
  await expect(openTabs(page).last()).toHaveAccessibleName('Settings')
})

/**
 * A section opened from the rail with a key, then Back: the step undone, the keyboard goes on
 * from the row that opened it, which Back left behind with the section's tab.
 */
const LEFT_FROM = {
  'from the row itself': async () => {},
  'from the tab strip': (page: Page) =>
    openTabs(page).and(page.locator('[aria-selected="true"]')).focus(),
  'from inside the section': (page: Page) =>
    requestsSection(page).getByRole('tab', { selected: true }).focus(),
}

for (const [where, move] of Object.entries(LEFT_FROM))
  test(`Back ${where} gives the focus to the row that opened the section`, async ({ page }) => {
    await serveSections(page)
    await page.goto(serializePlatformRoute({ module_id: 'planning', scope: globalScope }))
    await expect(visibleWorkspace(page)).toBeVisible()
    const row = requestsRow(page)
    await row.focus()
    await page.keyboard.press('Enter')
    await expect(requestsSection(page)).toBeVisible()
    await move(page)
    await page.goBack()
    await expect(requestsSection(page)).toBeHidden()
    await requestedShot(page, `back-${where.replaceAll(' ', '-')}`)
    await expect(row).toBeFocused()
    expect(await row.evaluate((node) => node.matches(':focus-visible'))).toBe(true)
  })

test('Back leaves the focus where the reader put it outside the workspace', async ({ page }) => {
  await serveSections(page)
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: globalScope }))
  await requestsRow(page).focus()
  await page.keyboard.press('Enter')
  await expect(requestsSection(page)).toBeVisible()
  const elsewhere = destination(page, 'volumes')
  await elsewhere.focus()
  await page.goBack()
  await expect(requestsSection(page)).toBeHidden()
  await expect(elsewhere).toBeFocused()
})
