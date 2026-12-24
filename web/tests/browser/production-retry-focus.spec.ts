/**
 * A read that failed and is asked again from the keyboard, in every section of the app: the
 * failure goes with the Retry pressed, and the focus stays in the view that shows the answer
 * (DESIGN.md, «Accessibility»). The sections are the module registry's own and each module's
 * list of them, and a section's ways to ask again are read from the screen, so a new section or
 * a new failure is a case here with no line of its own.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { SETTINGS_SECTIONS } from '@/pages/settings/utils/settingsSections.ts'

import {
  CONTEXT_SECTION,
  MCP_ACTIVITY_SECTION,
  OVERVIEW,
  PAUSES_SECTION,
  QUOTA_SECTIONS,
  TOKEN_KINDS_SECTION,
  WAITS_SECTION,
} from '@/shared/api/analyticsAddress.ts'
import { USAGE_DIMENSIONS } from '@/shared/api/analyticsApi.ts'
import type { ModuleId } from '@/shared/api/platformModuleContract.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { moduleRegistrations } from '../support/moduleRegistrations.ts'
import { frames } from './frames.ts'
import { failRead } from './heldWrite.ts'
import { requestedShot } from './keptShots.ts'
import { globalScope, spaceScope } from './planningFixtures.ts'
import { serveSections } from './returnPage.ts'
import { test } from './test.ts'
import { visibleWorkspace } from './workspacePage.ts'

type State = Record<string, string>

/** The sections of a module that has more than one, by the address that opens each. */
const SECTIONS: Partial<Record<ModuleId, State[]>> = {
  planning: ['list', 'board', 'graph'].map((view) => ({ view })),
  settings: SETTINGS_SECTIONS.map((section) => ({ section })),
  analytics: [
    OVERVIEW,
    TOKEN_KINDS_SECTION,
    ...QUOTA_SECTIONS,
    PAUSES_SECTION,
    CONTEXT_SECTION,
    WAITS_SECTION,
    MCP_ACTIVITY_SECTION,
    ...USAGE_DIMENSIONS,
  ].map((by) => ({ by, open: 'section' })),
}

/** What the frame round the views reads, which keeps answering: the views' own reads fail. */
const FRAME = /^\/api\/(?:security\/bootstrap|modules$|platform\/|live|stream|events)/u

const RETRY = /^(?:Retry|Try again)$/u

/** Opens `state` of `module` with every read of the view refused, until told to answer. */
async function openRefused(page: Page, module: ModuleId, state: State) {
  await serveSections(page)
  let refused = true
  await page.route(
    (url) => url.pathname.startsWith('/api/') && !FRAME.test(url.pathname),
    (route) => (refused && route.request().method() === 'GET' ? failRead(route) : route.fallback()),
  )
  await page.goto(
    serializePlatformRoute({
      module_id: module,
      scope: module === 'planning' ? spaceScope : globalScope,
      state,
    }),
  )
  await expect(visibleWorkspace(page)).toBeVisible()
  return () => {
    refused = false
  }
}

/** Where the focus is: in the view on show, elsewhere in the app, or on the page itself. */
const focusPlace = (page: Page) =>
  page.evaluate(() => {
    const active = document.activeElement
    if (active === null || active === document.body) return 'the page'
    return active.closest('[role="tabpanel"][data-key]') ? 'the view' : 'the app'
  })

const cases = moduleRegistrations().flatMap(({ manifest: { module_id } }) =>
  (SECTIONS[module_id] ?? [{}]).map((state) => ({
    module: module_id,
    name: [module_id, ...Object.values(state)].join(' '),
    state,
  })),
)

/**
 * The sections with no Retry in them: General reads nothing of its own, and the questions say a
 * read failed beside the Refresh they always have.
 */
const NO_RETRY = new Set(['settings general', 'requests'])

/** The view with nothing in it still waited for, and its Retries. */
async function answered(page: Page) {
  const view = visibleWorkspace(page)
  await expect(view.locator('[aria-busy="true"]')).toHaveCount(0)
  await frames(page.locator(':root'))
  return view.getByRole('button', { name: RETRY })
}

test('the sections left out below have no Retry', async ({ page }) => {
  const left = cases.filter(({ name }) => NO_RETRY.has(name))
  expect(left).toHaveLength(NO_RETRY.size)
  for (const { module, state } of left) {
    await openRefused(page, module, state)
    await expect(await answered(page)).toHaveCount(0)
  }
})

test('a row that took the focus of its button hands it on as it leaves in its turn', async ({
  page,
}) => {
  await serveSections(page)
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: globalScope }))
  await expect(visibleWorkspace(page)).toBeVisible()
  // The button goes at once, as an answered question does, and its row between two frames after the
  // focus came to it, as a read that has nothing of it takes it away.
  await visibleWorkspace(page).evaluate((view) => {
    const list = document.createElement('section')
    list.dataset.list = ''
    list.innerHTML = '<ul><li><button type="button">Cancel</button></li></ul>'
    view.prepend(list)
    const row = list.querySelector('li')
    row?.addEventListener('focus', () => setTimeout(() => row.remove()))
    const button = list.querySelector('button')
    button?.focus()
    button?.remove()
  })
  await expect(page.locator('[data-list]')).toBeFocused()
})

for (const width of [1440, 390])
  for (const { module, name, state } of cases.filter((one) => !NO_RETRY.has(one.name)))
    test(`${name} at ${String(width)}: Enter on Retry leaves the focus in the view`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      const answer = await openRefused(page, module, state)
      await expect(
        visibleWorkspace(page).getByRole('button', { name: RETRY }).first(),
      ).toBeVisible()
      const retry = await answered(page)
      const failures = await retry.count()
      answer()
      // A read the double has no answer for fails again, and is asked no more than once a failure.
      for (let left = failures; left > 0; left = Math.min(left - 1, await retry.count())) {
        await retry.first().focus()
        await page.keyboard.press('Enter')
        await answered(page)
        await requestedShot(page, `retry-${name.replaceAll(' ', '-')}-${String(width)}`)
        await expect.poll(() => focusPlace(page)).toBe('the view')
      }
    })
