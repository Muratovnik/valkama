import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installAlerts } from './alertsFixtures.ts'
import { installBackend } from './backend.ts'
import { narrowDoctorReport } from './doctorFixtures.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { globalScope, spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'
import { openScope } from './workspacePage.ts'

/** What a part of the page says, its words run together. */
const words = (part: Locator) => part.evaluate((node) => node.textContent?.trim() ?? '')

const SECTIONS = [
  'General',
  'Notifications',
  'Accounts and quota',
  'Model prices',
  'Participation',
  'Diagnostics',
] as const

async function openSettingsSection(page: Page, name: (typeof SECTIONS)[number]) {
  await page.getByRole('tablist', { name: 'Settings section' }).getByRole('tab', { name }).click()
}

test('Settings sections share one measure and one compact control lane', async ({ page }) => {
  await installBackend(page)
  await page.setViewportSize({ width: 1920, height: 1009 })
  await page.goto(serializePlatformRoute({ module_id: 'settings', scope: spaceScope }))

  const settings = page.locator('.settings-page')
  const pageBox = await settings.boundingBox()
  const generalBox = await page.locator('.settings-general').boundingBox()
  expect(pageBox).not.toBeNull()
  expect(generalBox).not.toBeNull()
  expect(Math.abs((generalBox?.width ?? 0) - (pageBox?.width ?? 0))).toBeLessThan(2)

  const sectionControl = page.getByRole('tablist', { name: 'Settings section' })
  const sectionControlBox = await sectionControl.boundingBox()
  expect(Math.abs((sectionControlBox?.x ?? 0) - (pageBox?.x ?? 0))).toBeLessThan(2)
  // The section's own heading is the switch: no line beside it restates it, so the head says
  // what its switch says and nothing more.
  const head = page.locator('.settings-page-head')
  await expect(head.getByRole('tablist', { name: 'Settings section' })).toBeVisible()
  expect(await words(sectionControl)).not.toBe('')
  expect(await words(head)).toBe(await words(sectionControl))

  // Where each control is drawn from: a switch's track, whose target reaches past it.
  const controlLefts: number[] = []
  for (const [section, control] of [
    ['General', '.settings-general-control'],
    ['Notifications', '.settings-alerts-control'],
  ] as const) {
    await openSettingsSection(page, section)
    const controls = page.locator(control)
    await expect(controls.first()).toBeVisible()
    controlLefts.push(
      ...(await controls.evaluateAll((nodes) =>
        nodes.map(
          (node) => (node.querySelector('.toggle-track') ?? node).getBoundingClientRect().left,
        ),
      )),
    )
  }
  expect(controlLefts.length).toBeGreaterThan(2)
  expect(Math.max(...controlLefts) - Math.min(...controlLefts)).toBeLessThan(2)
  expect(controlLefts[0] - (pageBox?.x ?? 0)).toBeGreaterThan((pageBox?.width ?? 0) * 0.48)
  expect(controlLefts[0] - (pageBox?.x ?? 0)).toBeLessThan((pageBox?.width ?? 0) * 0.53)

  await openSettingsSection(page, 'Diagnostics')
  const diagnosticsBox = await page.locator('.installation-health').boundingBox()
  expect(Math.abs((diagnosticsBox?.width ?? 0) - (pageBox?.width ?? 0))).toBeLessThan(2)

  for (const width of [1024, 816, 360]) {
    await page.setViewportSize({ width, height: 900 })
    for (const section of SECTIONS) {
      await openSettingsSection(page, section)
      await expectNoSilentClipping(page, `English Settings ${section} at ${width}px`)
      const stage = await page.locator('.module-stage').boundingBox()
      const content = await page.locator('.settings-page').boundingBox()
      expect(content && stage && content.x >= stage.x).toBeTruthy()
      expect(content && stage && content.x + content.width <= stage.x + stage.width).toBeTruthy()
    }
  }
})

test('Settings has nothing to switch modules with and nothing the registry used to show', async ({
  page,
}) => {
  await installBackend(page)
  await page.goto(serializePlatformRoute({ module_id: 'settings', scope: spaceScope }))
  await expect(page.getByRole('heading', { name: 'Interface', exact: true })).toBeVisible()
  await expect(
    page.getByRole('heading', { name: 'Opening sessions and files', exact: true }),
  ).toBeVisible()

  // The module list is the build's, so there is no section that changes it.
  const sections = page.getByRole('tablist', { name: 'Settings section' }).getByRole('tab')
  await expect(sections).toHaveText([...SECTIONS])
  for (const section of SECTIONS) {
    await openSettingsSection(page, section)
    for (const heading of ['Modules', 'Integrations', 'Project assignments'])
      await expect(page.getByRole('heading', { name: heading, exact: true })).toHaveCount(0)
    await expect(
      page.locator('.settings-page').getByRole('switch', { name: 'Spaces' }),
    ).toHaveCount(0)
  }
  await expect(
    page
      .getByRole('navigation', { name: 'Sections' })
      .getByRole('button', { name: 'Home', exact: true })
      .and(page.locator('.module-planning')),
  ).toBeVisible()
})

test('notifications are two presses from any page, the switch on the first screen', async ({
  page,
}) => {
  await installBackend(page)
  await installAlerts(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(serializePlatformRoute({ module_id: 'analytics', scope: globalScope }))
  await page.locator('.nav-item.module-settings').click()
  await openSettingsSection(page, 'Notifications')
  const installation = page.getByRole('region', { name: 'This Valkama installation' })
  await expect(installation.getByRole('heading', { name: 'Windows notifications' })).toBeVisible()
  await expect(
    installation.getByRole('switch', { name: 'Show Valkama notifications' }),
  ).toBeInViewport({ ratio: 1 })
  await page.reload()
  await expect(page.getByRole('tab', { name: 'Notifications' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
})

test('an address of the quota switch from when General held it still leads to the switch', async ({
  page,
}) => {
  await installBackend(page)
  await page.goto(
    serializePlatformRoute({
      module_id: 'settings',
      scope: globalScope,
      state: { section: 'general', query: 'quota-poll' },
    }),
  )
  await expect(page.getByRole('tab', { name: 'Accounts and quota' })).toHaveAttribute(
    'aria-selected',
    'true',
  )
  await expect(
    page.getByRole('switch', { name: 'Check the Claude Code quota automatically' }),
  ).toBeFocused()
})

test('the tabs stay reachable after scrolling to the last General settings on a phone', async ({
  page,
}) => {
  await installBackend(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(serializePlatformRoute({ module_id: 'settings', scope: spaceScope }))
  const tabs = page.getByRole('tablist', { name: 'Settings section' })
  const client = page.getByRole('region', { name: 'This browser or app' })
  const opening = client.getByRole('heading', { name: 'Opening sessions and files' })
  await opening.scrollIntoViewIfNeeded()
  await expect(opening).toBeInViewport()
  await expect(tabs).toBeInViewport()
  const participation = tabs.getByRole('tab', { name: 'Participation' })
  await participation.click()
  await expect(participation).toHaveAttribute('aria-selected', 'true')
})

test('the sections are tabs that open on Enter, since Diagnostics runs the checks', async ({
  page,
}) => {
  await installBackend(page)
  await page.goto(serializePlatformRoute({ module_id: 'settings', scope: spaceScope }))
  const strip = page.getByRole('tablist', { name: 'Settings section' })
  const [general, alerts, participation, diagnostics] = [
    strip.getByRole('tab', { name: 'General' }),
    strip.getByRole('tab', { name: 'Notifications' }),
    strip.getByRole('tab', { name: 'Participation' }),
    strip.getByRole('tab', { name: 'Diagnostics' }),
  ]
  const panel = page.getByRole('tabpanel', { name: /^Settings/u }).getByRole('tabpanel')
  await expect(panel).toHaveAttribute('aria-labelledby', (await general.getAttribute('id')) ?? '')
  await general.focus()
  // The arrows walk the tabs and open nothing: opening Diagnostics reads the installation.
  await page.keyboard.press('ArrowRight')
  await expect(alerts).toBeFocused()
  await expect(alerts).toHaveAttribute('aria-selected', 'false')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(participation).toBeFocused()
  await expect(participation).toHaveAttribute('aria-selected', 'false')
  await page.keyboard.press('ArrowRight')
  await expect(diagnostics).toBeFocused()
  await expect(diagnostics).toHaveAttribute('aria-selected', 'false')
  await expect(page.getByRole('heading', { name: 'Interface', exact: true })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(diagnostics).toHaveAttribute('aria-selected', 'true')
  await expect(panel).toHaveAttribute(
    'aria-labelledby',
    (await diagnostics.getAttribute('id')) ?? '',
  )
  await expect(diagnostics).toHaveAttribute('aria-controls', (await panel.getAttribute('id')) ?? '')
})

test('a link to the retired Workspace section opens General', async ({ page }) => {
  await installBackend(page)
  await page.goto(
    serializePlatformRoute({
      module_id: 'settings',
      scope: spaceScope,
      state: { section: 'workspace' },
    }),
  )
  await expect(page.getByRole('tab', { name: 'General' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('heading', { name: 'Interface', exact: true })).toBeVisible()
  // Shown present where an address names no section, in production-shell.spec.ts.
  await expect(page.locator('.route-recovery')).toHaveCount(0)
})

test('Settings reads the installation in levels, each problem with its fix', async ({ page }) => {
  await installBackend(page)
  await page.goto(serializePlatformRoute({ module_id: 'settings', scope: spaceScope }))
  await openSettingsSection(page, 'Diagnostics')
  const health = page.locator('.installation-health')
  await expect(health).toBeVisible()

  // The order is causal rather than by severity: a store that cannot be opened
  // makes every capability underneath it unknowable, so a reader working down
  // reaches a cause before its symptoms.
  const findings = health.locator('.health-attention .health-finding')
  await expect(findings).toHaveCount(2)
  await expect(findings.locator('.health-finding-title')).toHaveText([
    'The project list cannot be read',
    'The server runs another build',
  ])
  await expect(findings.nth(1)).toContainText('Install this build')
  await expect(findings.nth(0)).toContainText('valkama projects check')
  const counts = health.locator('.health-countline')
  await expect(counts.nth(0)).toHaveText(/Needs attention\s*2/)
  await expect(counts.nth(1)).toHaveText(/Passed checks\s*1/)
  await expect(
    health.locator('.health-passed-row').getByText('Store schema — Supported', { exact: true }),
  ).toBeVisible()
  await expect(health.locator('.health-passed button')).toHaveCount(0)
  await expect(page.locator('[data-scope-choice]')).toHaveCount(0)
  await openSettingsSection(page, 'Participation')
  const choices = await openScope(page)
  await expect(choices.locator('[data-scope-choice="space"]')).toBeVisible()
  await expect(choices.locator('[data-scope-choice="project"]')).toHaveCount(0)
})

test('Settings diagnostic actions stay readable at working widths', async ({ page }) => {
  await installBackend(page)
  await page.goto(serializePlatformRoute({ module_id: 'settings', scope: spaceScope }))
  for (const width of [1440, 1280, 816, 390, 360]) {
    await page.setViewportSize({ width, height: 960 })
    await openSettingsSection(page, 'General')
    await expectNoSilentClipping(page, `Readable Settings General at ${width}px`)
    await openSettingsSection(page, 'Diagnostics')
    const finding = page.locator('.health-finding').first()
    await expect(finding.locator('.health-action')).toBeVisible()
    const spacing = await finding.evaluate((element) => {
      const title = element.querySelector('.health-finding-state')?.getBoundingClientRect()
      const detail = element.querySelector('.health-detail')?.getBoundingClientRect()
      const action = element.querySelector('.health-action')?.getBoundingClientRect()
      if (!title || !detail || !action) throw new Error('Expected a complete diagnostic finding')
      const beside = action.left >= detail.right
      return {
        beside,
        titleGap: detail.top - title.bottom,
        // What to do stands apart from what is wrong: across the page, or under it on a phone.
        actionGap: beside ? action.left - detail.right : action.top - detail.bottom,
      }
    })
    expect(spacing.beside, `the action at ${width}px`).toBe(width >= 1280)
    expect(spacing.titleGap).toBeGreaterThanOrEqual(8)
    expect(spacing.actionGap).toBeGreaterThanOrEqual(10)
    await expectNoSilentClipping(page, `Readable diagnostics at ${width}px`)
  }
})

test('Russian diagnostic findings and expanded details fit within the card', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('valkama-locale', 'ru'))
  await installBackend(page)
  await page.route('**/api/doctor', (route) => route.fulfill({ json: narrowDoctorReport }))
  await page.goto(
    serializePlatformRoute({
      module_id: 'settings',
      scope: spaceScope,
      state: { section: 'diagnostics' },
    }),
  )
  const health = page.locator('.installation-health')
  await expect(
    health
      .getByText('Локальный журнал диагностики длительных сессий разработки', { exact: false })
      .first(),
  ).toBeVisible()
  await health.locator('.health-optional button').first().click()
  await health.locator('[data-check="long-source"] .health-technical button').click()
  for (const width of [1280, 816, 390, 360]) {
    await page.setViewportSize({ width, height: 900 })
    const overflowing = await health.locator('.health-finding').evaluateAll((cards) =>
      cards.flatMap((card) => {
        const bound = card.getBoundingClientRect()
        return [...card.querySelectorAll<HTMLElement>('*')]
          .filter((child) => {
            const rect = child.getBoundingClientRect()
            return rect.width > 1 && rect.height > 1 && rect.right > bound.right + 1
          })
          .map((child) => child.className.toString())
      }),
    )
    expect(overflowing, `diagnostic card at ${String(width)}`).toEqual([])
    await expectNoSilentClipping(
      page,
      `Russian diagnostics at ${String(width)}`,
      ' .installation-health',
    )
  }
})

// A setting whose control column is a stack — a caption over each of two places, a list of
// checkboxes — is named on the line of the first thing in it, not half way down: «Claude
// Code» stood 49px below the first place it names. A row of one control stays centred on it.
const namedRows = async (page: Page) => {
  await expect(page.locator('.settings-row').first()).toBeVisible()
  return page.locator('.settings-row').evaluateAll((all) =>
    all.map((row) => {
      const label = row.querySelector('.settings-row-label')
      const identity = row.querySelector('.settings-row-identity')?.getBoundingClientRect()
      const control = row.querySelector('.settings-row-control')
      const column = control?.getBoundingClientRect()
      if (!label || !identity || !control || !column) throw new Error('Expected a whole row')
      // The foot of the first line of words the control column shows.
      let first = Number.NaN
      const walker = document.createTreeWalker(control, NodeFilter.SHOW_TEXT)
      for (let at = walker.nextNode(); at && Number.isNaN(first); at = walker.nextNode()) {
        const range = document.createRange()
        range.selectNodeContents(at)
        const [rect] = range.getClientRects()
        if (at.textContent?.trim() && rect && rect.height > 0) first = rect.bottom
      }
      const words = document.createRange()
      words.selectNodeContents(label)
      return {
        label: label.textContent ?? '',
        // One control stands at most 44px high; a caption over it, or a second one, is a stack.
        stack: column.height > 60,
        fromFirstLine: Math.round(words.getClientRects()[0].bottom - first),
        fromMiddle: Math.round(identity.top + identity.height / 2 - column.top - column.height / 2),
      }
    }),
  )
}

test('a setting is named at the top of a stack and beside a single control', async ({ page }) => {
  await installBackend(page)
  await installAlerts(page)
  await page.setViewportSize({ width: 1500, height: 1800 })
  await page.goto(serializePlatformRoute({ module_id: 'settings', scope: spaceScope }))
  const rows = await namedRows(page)
  await openSettingsSection(page, 'Notifications')
  await expect(page.getByRole('switch', { name: 'Show Valkama notifications' })).toBeVisible()
  rows.push(...(await namedRows(page)))
  const stacks = rows.filter(({ stack }) => stack)
  expect(stacks.map(({ label }) => label)).toEqual([
    'Claude Code',
    'Codex',
    'Other clients',
    'Events',
    'What to show',
  ])
  expect(stacks.filter(({ fromFirstLine }) => Math.abs(fromFirstLine) > 3)).toEqual([])
  const single = rows.filter(({ stack }) => !stack)
  expect(single.filter(({ fromMiddle }) => Math.abs(fromMiddle) > 2)).toEqual([])
})

// A switch's track is the mark of a target larger than itself (`DESIGN.md`, System rules): it
// stands on the edge of the column its row's control takes, and the target reaches outward.
// Inset in its target, every track in Settings stood 4px in from that edge at every width.
for (const width of [1440, 1024, 390])
  test(`each switch's track stands on its control column's edge at ${width} px`, async ({
    page,
  }) => {
    await installBackend(page)
    await installAlerts(page)
    await page.setViewportSize({ width, height: 1800 })
    await page.goto(serializePlatformRoute({ module_id: 'settings', scope: spaceScope }))
    const edges: { column: number; name: string; track: number }[] = []
    for (const [section, held] of [
      ['General', 2],
      ['Notifications', 1],
      ['Accounts and quota', 1],
      ['Model prices', 1],
    ] as const) {
      await openSettingsSection(page, section)
      const switches = page.locator('.settings-page').getByRole('switch')
      await expect(switches).toHaveCount(held)
      edges.push(
        ...(await switches.evaluateAll((all) =>
          all.map((control) => ({
            name: control.getAttribute('aria-label') ?? '',
            track:
              control.querySelector('.toggle-track')?.getBoundingClientRect().left ?? Number.NaN,
            column:
              control.closest('.settings-row-control')?.getBoundingClientRect().left ?? Number.NaN,
          })),
        )),
      )
    }
    console.log(`switch-edges-${width}: ${JSON.stringify(edges)}`)
    for (const { name, track, column } of edges)
      expect(Math.abs(track - column), `${name}: the track on the column's edge`).toBeLessThan(0.5)
  })

test('a key shows a choice a narrower window put out of sight, with its list', async ({ page }) => {
  await installBackend(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto(serializePlatformRoute({ module_id: 'settings', scope: spaceScope }))
  const choice = page
    .locator('.settings-general')
    .getByRole('combobox', { includeHidden: true })
    .last()
  await choice.focus()
  await page.setViewportSize({ width: 390, height: 260 })
  await page.locator('.settings-general').evaluate((part) => part.scrollIntoView())
  await expect(choice).not.toBeInViewport()
  await expect(choice).toBeFocused()

  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('option').first()).toBeVisible()
  await expect(choice).toBeInViewport()
})
