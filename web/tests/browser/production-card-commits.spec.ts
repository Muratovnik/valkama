import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { installDocuments } from './documentBackend.ts'
import { settled } from './documentBeside.ts'
import { now, spaceScope, workItemRef } from './planningFixtures.ts'
import { wheelToItsEnd } from './previewPage.ts'
import { test } from './test.ts'

test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } })

/**
 * A card's commits in «Связи»: each by its repository and its hash, with its project's name,
 * the one attached by hand marked as such, and each opening what git says of it through
 * `GET /api/commit`, asked by the repository and the hash.
 */

const commit = (repository: string, name: string, hash: string, subject: string) => ({
  repository,
  display_name: name,
  hash,
  subject,
  committed_at: now,
  session: '',
  agent: '',
  attached_by: 'server' as const,
  label: '',
})

const COMMITS = [
  commit(
    'alpha',
    'Alpha',
    'a3cc0de4f1b2c3d4e5f60718293a4b5c6d7e8f90',
    'build(web): rebuild the bundled UI',
  ),
  commit(
    'alpha-runtime',
    'Alpha Runtime',
    '5d1e0b97a1b2c3d4e5f6',
    'feat(alerts): deliver a tray alert',
  ),
  {
    ...commit('beta', 'Beta', '39014906c1d2e3f4a5b6', 'docs: record the alert model decision'),
    attached_by: 'manual' as const,
  },
]

for (const width of [1280, 390]) {
  test(`a card's commits stand in Relations with their projects at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 1000 })
    await installBackend(page, { card: (read) => ({ ...read, commits: COMMITS }) })
    const asked: URLSearchParams[] = []
    await page.route('**/api/commit?*', (route) => {
      const query = new URL(route.request().url()).searchParams
      asked.push(query)
      const json = query.has('file')
        ? { patch: '@@ -1 +1 @@\n-old\n+new', binary: false, truncated: false }
        : { files: ['src/sample.ts'], base: '', truncated: false }
      return route.fulfill({ json })
    })
    await page.goto(
      serializePlatformRoute({
        module_id: 'planning',
        scope: spaceScope,
        entity: planningWorkItemEntity(workItemRef),
      }),
    )
    const drawer = page.locator('.drawer')
    await drawer.getByRole('tab', { name: 'Relations', exact: true }).click()

    const rows = drawer.locator('[data-commit]')
    await expect(rows).toHaveCount(3)
    await expect(rows.locator('.commit-name')).toHaveText([
      'alpha · a3cc0de4',
      'alpha-runtime · 5d1e0b97',
      'beta · 39014906',
    ])
    await expect(rows.locator('.commit-project')).toHaveText(['Alpha', 'Alpha Runtime', 'Beta'])
    // Only the commit attached by hand says how it came.
    await expect(rows.locator('.commit-manual')).toHaveCount(1)
    await expect(drawer.locator('[data-commit="39014906c1d2e3f4a5b6"] .commit-manual')).toHaveText(
      'attached by hand',
    )

    // Nothing in a row runs past the drawer's edge, the longest name and subject included.
    const edge = await drawer.evaluate((node) => node.getBoundingClientRect().right)
    const rights = await rows.evaluateAll((all) =>
      all.flatMap((row) =>
        [...row.querySelectorAll('*')].map((part) => part.getBoundingClientRect().right),
      ),
    )
    expect(rights.length).toBeGreaterThan(0)
    expect(Math.max(...rights)).toBeLessThanOrEqual(edge + 0.5)

    // A press opens what git says of it, asked by its repository and its hash.
    const first = rows.nth(0)
    const wordEdge = await first.getByRole('button').evaluate((button) => {
      const words = document.createRange()
      words.selectNodeContents(button)
      return words.getBoundingClientRect().left
    })
    const subjectEdge = await first
      .getByText('build(web): rebuild the bundled UI')
      .evaluate((subject) => subject.getBoundingClientRect().left)
    expect(Math.abs(wordEdge - subjectEdge)).toBeLessThanOrEqual(1)
    await first.getByRole('button').click()
    const dialog = page.getByRole('dialog', { name: COMMITS[0].subject })
    const patch = dialog.getByRole('region', { name: 'src/sample.ts' })
    await expect(patch).toContainText('-old')
    await expect(patch).toContainText('+new')
    await expect(dialog.getByRole('button', { name: /Initial commit/u })).toBeVisible()
    expect(asked.map((query) => [query.get('repository'), query.get('hash')])).toEqual([
      ['alpha', 'a3cc0de4f1b2c3d4e5f60718293a4b5c6d7e8f90'],
      ['alpha', 'a3cc0de4f1b2c3d4e5f60718293a4b5c6d7e8f90'],
    ])
    expect(asked.at(-1)?.get('file')).toBe('src/sample.ts')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  })
}

const longPath = `src/${'shared-module/'.repeat(5)}worker.ts`
const paths = ['docs/plan.md', longPath, ...Array.from({ length: 30 }, (_, at) => `file-${at}.txt`)]
const revision = commit('demo', 'Demo', 'f'.repeat(40), 'Keep the earlier plan for comparison')
const changes = (file: string) =>
  [
    '@@ -1,80 +1,80 @@',
    ...Array.from({ length: 80 }, (_, i) => [
      `-old ${i} in ${file}`,
      `+new ${i} ${'x'.repeat(90)}`,
    ]).flat(),
  ].join('\n')

async function openChanges(
  page: Page,
  locale: string,
  relations: string,
  { files = paths, source = changes } = {},
) {
  await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
  await installBackend(page, { card: (read) => ({ ...read, commits: [revision] }) })
  await installDocuments(page)
  await page.route('**/api/commit?*', (route) => {
    const query = new URL(route.request().url()).searchParams
    const file = query.get('file')
    if (!query.has('view'))
      return route.fulfill({
        json: {
          kind: 'commit',
          value: query.get('hash'),
          resolved: true,
          detail:
            query.get('hash') === revision.hash
              ? 'Current revision details'
              : 'Parent revision details',
        },
      })
    return route.fulfill({
      json: file
        ? { patch: source(file), binary: false, truncated: false }
        : {
            files,
            file_ids: files.map((_, index) => `id-${index}`),
            base: 'c'.repeat(40),
            truncated: false,
          },
    })
  })
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      entity: planningWorkItemEntity(workItemRef),
    }),
  )
  const drawer = page.locator('.drawer')
  await drawer.getByRole('tab', { name: relations, exact: true }).click()
  await drawer.getByRole('button', { name: /demo · ffffffff/u }).click()
  const dialog = page.getByRole('dialog', { name: revision.subject })
  await settled(dialog)
  return dialog
}

async function metrics(element: Locator) {
  return element.evaluate((node) => {
    const rect = node.getBoundingClientRect()
    return {
      left: rect.left,
      top: rect.top,
      bottom: rect.bottom,
      right: rect.right,
      extra: node.scrollWidth - node.clientWidth,
      tone: getComputedStyle(node).backgroundColor,
      scrolled: node.scrollTop,
      ring:
        Number.parseFloat(getComputedStyle(node).outlineWidth) +
        Number.parseFloat(getComputedStyle(node).outlineOffset),
    }
  })
}

async function readByWheel(page: Page, patch: Locator, list: Locator) {
  const beginning = await metrics(patch)
  const rail = await metrics(list)
  expect(beginning.extra).toBeLessThanOrEqual(1)
  await patch.hover()
  await wheelToItsEnd(page, 600)
  const middle = await metrics(patch)
  expect(middle.scrolled).toBeGreaterThan(beginning.scrolled)
  await wheelToItsEnd(page, -600)
  const returned = await metrics(patch)
  const files = await metrics(list)
  expect(returned.scrolled).toBe(beginning.scrolled)
  expect(files.scrolled).toBe(rail.scrolled)
  expect(returned.top).toBe(beginning.top)
}

const labels = {
  en: {
    relations: 'Relations',
    files: 'Changed files',
    mark: 'Mark file as reviewed',
    reviewed: 'Reviewed',
    working: 'Open working copy',
    warning: 'The file on disk may differ from this commit.',
    window: 'Open in a new window',
    added: 'Added line',
    removed: 'Removed line',
  },
  ru: {
    relations: 'Связи',
    files: 'Изменённые файлы',
    mark: 'Отметить файл как просмотренный',
    reviewed: 'Просмотрен',
    working: 'Открыть рабочую копию',
    warning: 'Файл на диске может отличаться от версии в коммите.',
    window: 'Открыть в новом окне',
    added: 'Добавленная строка',
    removed: 'Удалённая строка',
  },
}

test.describe('reading the patch beside its file list', () => {
  for (const [locale, words] of Object.entries(labels)) {
    for (const width of [390, 720, 1280]) {
      test(`${locale} at ${width}px, return from a working copy and another file by keyboard`, async ({
        page,
      }, info) => {
        await page.setViewportSize({ width, height: 900 })
        const dialog = await openChanges(page, locale, words.relations)
        const list = dialog.getByRole('toolbar', { name: words.files })
        const original = list.getByRole('button', { name: /docs\/plan\.md/u })
        const other = list.getByRole('button', { name: longPath })
        await expect(list.getByRole('button')).toHaveCount(paths.length)
        expect(await list.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true)
        const closed = await metrics(list)
        expect(closed.extra).toBeLessThanOrEqual(1)
        await original.click()
        await expect(original).toBeFocused()
        const patch = dialog.getByRole('region', { name: 'docs/plan.md' })
        await expect(patch).toContainText('old 0 in docs/plan.md')
        await expect(dialog.getByRole('button', { name: /cccccccccccc/u })).toBeVisible()
        await expect(dialog.getByRole('button', { name: /ffffffffffff/u })).toBeVisible()
        const working = dialog.getByRole('link', { name: words.working })
        await expect(working).toHaveAccessibleName(new RegExp(words.warning, 'u'))
        const added = patch.locator('[data-change="added"]')
        const removed = patch.locator('[data-change="removed"]')
        await expect(added).toHaveCount(80)
        await expect(removed).toHaveCount(80)
        const addition = await metrics(added.first())
        const deletion = await metrics(removed.first())
        expect(addition.tone).not.toBe(deletion.tone)
        await expect(added.first().getByRole('img', { name: words.added })).toHaveText('+')
        await expect(removed.first().getByRole('img', { name: words.removed })).toHaveText('-')
        await expect(dialog.getByText('Demo', { exact: true })).toHaveCount(1)
        await expect(dialog.getByRole('heading', { name: revision.subject })).toBeInViewport()
        const subjects = await dialog
          .getByText(revision.subject, { exact: true })
          .evaluateAll(
            (nodes) => nodes.filter((node) => node.getBoundingClientRect().width > 1).length,
          )
        expect(subjects).toBe(1)
        const content = await dialog.textContent()
        const hashes = content?.match(/[cf]{8,}/gu)
        expect(hashes).toEqual(['cccccccccccc', 'ffffffffffff'])
        await readByWheel(page, patch, list)
        const action = await metrics(dialog.getByRole('button', { name: words.mark }))
        const code = await metrics(patch)
        expect(action.bottom).toBeLessThan(code.top)
        expect(action.left).toBeGreaterThanOrEqual(code.left)
        expect(action.right).toBeLessThanOrEqual(code.right)
        const surface = await metrics(dialog)
        expect(surface.extra).toBeLessThanOrEqual(1)
        await page.keyboard.press('Tab')
        await expect(dialog.getByRole('button', { name: words.mark })).toBeFocused()
        await page.keyboard.press('Space')
        await expect(original).toContainText(words.reviewed)
        await page.keyboard.press('Tab')
        await expect(working).toBeFocused()
        await page.keyboard.press('Enter')
        const viewer = page.locator('.document-drawer')
        await settled(viewer)
        await expect(viewer.getByRole('heading', { name: 'The migration plan' })).toHaveCount(1)
        await expect(viewer.getByText(/Why this plan exists/u)).toBeInViewport()
        await page.evaluate(() => {
          window.open = () => null
        })
        await viewer.getByRole('button', { name: words.window }).click()
        await expect(viewer.getByText(/Why this plan exists/u)).toBeInViewport()
        await page.screenshot({ path: info.outputPath(`document-${locale}-${width}.png`) })
        await page.keyboard.press('Escape')
        await expect(working).toBeFocused()
        await page.keyboard.press('Tab')
        await expect(patch).toBeFocused()
        await page.keyboard.press('End')
        await expect(added.last()).toBeInViewport()
        const position = await patch.evaluate((node) => node.scrollHeight - node.clientHeight)
        expect(position).toBeGreaterThan(0)
        await expect.poll(() => patch.evaluate((node) => node.scrollTop)).toBe(position)
        await expect(original).toBeInViewport()
        await page.screenshot({ path: info.outputPath(`patch-${locale}-${width}.png`) })
        await page.keyboard.press('Shift+Tab')
        await page.keyboard.press('Shift+Tab')
        await page.keyboard.press('Shift+Tab')
        await expect(original).toBeFocused()
        await page.keyboard.press('ArrowDown')
        await expect(other).toBeFocused()
        await expect(original).toHaveAttribute('aria-expanded', 'true')
        const focused = await metrics(other)
        const active = await metrics(original)
        expect(focused.ring).toBeGreaterThan(0)
        expect(focused.top - focused.ring).toBeGreaterThan(active.bottom)
        expect(focused.tone).not.toBe(active.tone)
        await other.hover()
        const hover = await metrics(other)
        await original.hover()
        const chosen = await metrics(original)
        expect(chosen.tone).not.toBe(hover.tone)
        await page.keyboard.press('Enter')
        const next = dialog.getByRole('region', { name: longPath })
        await expect(next).toContainText(`old 0 in ${longPath}`)
        await expect(other).toHaveAttribute('aria-expanded', 'true')
        await expect(other).toBeInViewport()
        const fresh = await metrics(next)
        expect(fresh.scrolled).toBe(0)
        await readByWheel(page, next, list)
        await page.keyboard.press('ArrowUp')
        await page.keyboard.press('Enter')
        await expect(original).toHaveAttribute('aria-expanded', 'true')
        await expect(original).toContainText(words.reviewed)
        await expect(added.last()).toBeInViewport()
        const restored = await metrics(patch)
        expect(restored.scrolled).toBe(position)
        const press = await metrics(original)
        const rail = await metrics(list)
        expect(press.left).toBeGreaterThan(rail.left)
        expect(press.right).toBeLessThan(rail.right)
        expect(press.top).toBeGreaterThanOrEqual(rail.top)
        expect(press.bottom).toBeLessThanOrEqual(rail.bottom)
      })
    }
  }
})

for (const [width, height] of [
  [860, 570],
  [1024, 768],
] as const) {
  test(`a short replacement fits on opening at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    const dialog = await openChanges(page, 'ru', labels.ru.relations, {
      files: ['docs/plan.md'],
      source: () =>
        'diff --git a/docs/plan.md b/docs/plan.md\nindex abc..def\n--- a/docs/plan.md\n+++ b/docs/plan.md\n@@ -1,7 +1,7 @@\n one\n two\n three\n-before\n+after\n five\n six\n seven',
    })
    await expect(dialog.locator('[data-change="removed"]')).toBeInViewport({ ratio: 1 })
    await expect(dialog.locator('[data-change="added"]')).toBeInViewport({ ratio: 1 })
    await page.getByRole('button', { name: labels.ru.mark }).click()
    await expect(dialog.getByText('Просмотрено 1 из 1')).toBeVisible()
  })
}

test('on a wide pane the file list jumps within a continuous review', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const dialog = await openChanges(page, 'en', labels.en.relations)
  await dialog.getByRole('button', { name: 'Show all patches' }).click()
  const list = dialog.getByRole('toolbar')
  await list.getByRole('button', { name: longPath }).click()
  const second = dialog.getByRole('region', { name: longPath })
  await expect(second).toContainText('old 0')
  await expect(second).toBeInViewport()
  await expect(dialog.getByRole('region', { name: 'docs/plan.md' })).toBeAttached()
})

test('Escape from the parent and commit summaries restores the original review', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  const dialog = await openChanges(page, 'en', labels.en.relations)
  const patch = dialog.getByRole('region', { name: 'docs/plan.md' })
  await expect(patch).toContainText('old 0')
  for (const [name, detail] of [
    ['Parent cccccccccccc', 'Parent revision details'],
    ['Commit ffffffffffff', 'Current revision details'],
  ] as const) {
    const target = dialog.getByRole('button', { name })
    await target.click()
    await expect(page.getByText(detail)).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(target).toBeFocused()
    await expect(patch).toContainText('old 0')
  }
})
