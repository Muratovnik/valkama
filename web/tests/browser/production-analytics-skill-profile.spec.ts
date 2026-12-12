/** The profile reads one project on demand. Previewing a change never calls a client. */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { CONTEXT_SECTION } from '@/shared/api/analyticsAddress.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { contextAnswer, noContext } from '../fixtures/contextSection.ts'
import { profileAnswer } from '../fixtures/skillProfile.ts'
import { openPanel, pageScroll, record, serve } from './analyticsPage.ts'
import { ADDRESS, LOCALES, serveContext, speak, words } from './contextPanel.ts'
import { projectId, spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'

const project = serializePlatformRoute({
  module_id: 'analytics',
  scope: { ...spaceScope, project_ref: { project_id: projectId } },
  state: { by: CONTEXT_SECTION },
})

async function settings(page: Page) {
  const calls: string[] = []
  let status = 200
  await page.route('**/api/analytics/skill-profile**', async (route) => {
    const request = route.request()
    calls.push(`${request.method()} ${new URL(request.url()).search}`)
    await route.fulfill({ status, json: profileAnswer(projectId) })
  })
  return {
    calls,
    reply: (code: number) => {
      status = code
    },
  }
}

async function edges(rows: Locator) {
  return rows.evaluateAll((items) => {
    const left = items.map((item) => item.getBoundingClientRect().left)
    const overflow = items.map((item) => item.scrollWidth - item.clientWidth)
    return {
      drift: Math.max(...left) - Math.min(...left),
      overflow: Math.max(...overflow),
    }
  })
}

async function frames(list: Locator) {
  return list.evaluate(async (element) => {
    const widths = []
    for (let frame = 0; frame < 4; frame++) {
      await new Promise(requestAnimationFrame)
      widths.push(element.scrollWidth - element.clientWidth)
    }
    return widths
  })
}

for (const locale of LOCALES) {
  const labels = words(locale).profile
  for (const width of [390, 720, 1280]) {
    test(`${locale} project skill profile at ${width}px`, async ({ page }, info) => {
      await speak(page, locale)
      await serve(page)
      await serveContext(page, contextAnswer())
      const profile = await settings(page)
      await page.setViewportSize({ width, height: 900 })
      await openPanel(page, project)
      const disclosure = page.getByRole('button', { name: labels.title, exact: true })
      await expect(disclosure).toHaveAttribute('aria-expanded', 'false')
      expect(profile.calls).toEqual([])
      await disclosure.press('Enter')
      const codex = page.getByRole('list', { name: 'Codex' })
      const claude = page.getByRole('list', { name: 'Claude Code' })
      const copies = codex.getByRole('listitem')
      await expect(copies).toHaveCount(3)
      await expect(codex.getByText('release-notes', { exact: true })).toHaveCount(2)
      await expect(codex.getByText(labels.seen, { exact: true })).toHaveCount(2)
      await expect(codex.getByText(labels.unseen, { exact: true })).toHaveCount(1)
      await expect(codex.getByText(labels.state.unknown)).toBeVisible()
      await expect(codex.getByRole('button')).toHaveCount(2)
      await expect(page.getByText(labels.partial, { exact: true })).toBeVisible()
      await expect(claude.getByText(labels.state['user-invocable-only'])).toBeVisible()
      await claude.getByRole('button', { name: labels.preview }).click()
      await expect(claude.getByRole('status')).toContainText(
        labels.switches.plugin
          .replace('{current}', labels.state.on)
          .replace('{next}', labels.state.off),
      )
      await expect(claude.getByRole('status')).toContainText(
        labels.target.plugin.replace('{plugin}', 'handbook@examples'),
      )
      await page.evaluate(() => document.fonts.ready)
      const initial = await edges(copies)
      await claude.getByRole('button', { name: labels.hide }).click()

      const selected = copies.filter({ hasText: '.agents/skills/outline/SKILL.md' })
      await expect(selected).toHaveCount(1)
      await selected.getByRole('button', { name: labels.preview }).press('Enter')
      const between = await frames(codex)
      const preview = selected.getByRole('status')
      await expect(preview).toContainText(labels.target.file)
      await expect(preview).toContainText(`${labels.state.off} → ${labels.state.on}`)
      await expect(selected.getByRole('button', { name: labels.hide })).toBeFocused()
      await expect(codex.getByRole('status')).toHaveCount(1)
      const changed = await edges(copies)
      const pageOverflow = await pageScroll(page)
      const name = `skill-profile-${locale}-${width}`
      await record(info, name, { initial, changed, between, pageOverflow })
      expect(initial.drift).toBeLessThanOrEqual(1)
      expect(changed.drift).toBeLessThanOrEqual(1)
      expect(initial.overflow).toBe(0)
      expect(changed.overflow).toBe(0)
      expect(between).toEqual([0, 0, 0, 0])
      expect(pageOverflow).toBe(0)
      await info.attach(`${name}.png`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      const search = page.getByRole('searchbox', { name: labels.search })
      await search.fill('outline')
      await expect(copies).toHaveCount(1)
      await expect(preview).toHaveCount(0)
      await expect(selected.getByText(labels.state.off, { exact: false })).toBeVisible()
      expect(profile.calls).toEqual([`GET ?project=${projectId}`])
      profile.reply(500)
      const refresh = page.getByRole('button', { name: labels.refresh, exact: true })
      await refresh.click()
      await expect(page.getByText(labels.stale)).toBeVisible()
      await expect(selected.getByRole('button', { name: labels.preview })).toBeDisabled()
      profile.reply(200)
      await refresh.click()
      await expect(selected.getByRole('button', { name: labels.preview })).toBeEnabled()
      await expect(search).toHaveValue('outline')
    })
  }
}

test('no profile read across all projects, then a project without activity and a missing root', async ({
  page,
}) => {
  await speak(page, 'en')
  await serve(page)
  await serveContext(page, noContext())
  const profile = await settings(page)
  const labels = words('en').profile
  const disclosure = page.getByRole('button', { name: labels.title, exact: true })
  await openPanel(page, ADDRESS)
  await disclosure.click()
  await expect(page.getByText(labels.choose)).toBeVisible()
  expect(profile.calls).toEqual([])
  await openPanel(page, project)
  await disclosure.click()
  const codex = page.getByRole('list', { name: 'Codex' })
  await expect(codex.getByText(labels.unseen, { exact: true })).toHaveCount(3)
  await expect(codex.getByRole('button')).toHaveCount(2)
  profile.reply(404)
  await page.getByRole('button', { name: labels.refresh }).click()
  await expect(page.getByText(labels.missing)).toBeVisible()
  await expect(codex).toHaveCount(0)
})
