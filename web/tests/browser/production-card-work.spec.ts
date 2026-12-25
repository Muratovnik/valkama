/**
 * Whether anybody works on a task, on its card in the built application: a task worked on names
 * its state, one that waits says so with the reason its tile gives, and one given back with
 * commits off the main branch names them, their branch and who held it, and marks them in the
 * list of commits. The menu of the state goes on naming the states of the workflow.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { shot } from './boardPage.ts'
import { shortHolderCard } from './openSessionFixtures.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'
import { test } from './test.ts'

const CARD = serializePlatformRoute({
  module_id: 'planning',
  scope: spaceScope,
  entity: planningWorkItemEntity(workItemRef),
})
const AT = '2026-08-13T08:00:00Z'
const HASHES = ['a3cc0de4', '5d1e0b97', '39014906'].map((start) => start.padEnd(40, '0'))
const commit = (hash: string, at: number) => ({
  repository: 'alpha',
  hash,
  subject: ['feat: keep the draft of a report', 'fix: read the file once', 'docs: say how'][at],
})

type Read = Record<string, unknown>
const attached = {
  links: [],
  commits: HASHES.map((hash, at) => ({
    ...commit(hash, at),
    display_name: 'Alpha',
    committed_at: AT,
    session: '',
    agent: '',
    attached_by: 'server',
    label: '',
  })),
}
const active = (read: Read, work: object) => ({
  ...shortHolderCard(read),
  ...attached,
  state: { ...(read.state as object), key: 'dev', name: 'Dev', category: 'active' },
  work: { last_work_at: AT, taken_at: AT, waits: null, ...work },
})
const CARDS = {
  working: (read: Read) => active(read, { working: true }),
  waiting: (read: Read) => active(read, { working: false, waits: 'unmerged', commits: 3 }),
  free: (read: Read) => ({
    ...read,
    ...attached,
    state: { ...(read.state as object), key: 'ready', name: 'Ready', category: 'ready' },
    claim_ref: '',
    claim: null,
    claim_state: null,
    unmerged_work: {
      holder: 'claude (session 00000000-0000-4000-8000-000000000021)',
      commits_total: 2,
      commits: HASHES.slice(0, 2).map((hash, at) => ({
        ...commit(hash, at),
        main: 'main',
        branches: ['report-draft'],
        branches_total: 1,
      })),
    },
  }),
}

async function open(page: Page, width: number, kind: keyof typeof CARDS) {
  await page.addInitScript(() => localStorage.setItem('valkama-locale', 'ru'))
  await page.setViewportSize({ width, height: 900 })
  await installBackend(page, { card: CARDS[kind] })
  await page.goto(CARD)
  const drawer = page.locator('.drawer')
  await expect(drawer.locator('[data-fact="state"]')).toBeVisible()
  await expect(drawer).toHaveCSS('transform', 'none')
  return drawer
}

for (const width of [1280, 390]) {
  test(`a task worked on names its state at ${width}px`, async ({ page }, info) => {
    const drawer = await open(page, width, 'working')
    await page.screenshot(shot(info, `card-working-${width}.png`))
    await expect(drawer.locator('[data-fact="state"]')).toContainText('В работе')
    await expect(drawer.locator('[data-hindrance]')).toHaveCount(0)
  })

  test(`a task that waits says so and for what at ${width}px`, async ({ page }, info) => {
    const drawer = await open(page, width, 'waiting')
    await page.screenshot(shot(info, `card-waiting-${width}.png`))
    const state = drawer.locator('[data-fact="state"]')
    await expect(state).toContainText('Ждёт')
    await expect(state).not.toContainText('В работе')
    await expect(drawer.locator('[data-hindrance]')).toHaveText(['3 коммита не в основной ветке'])
    await expectNoSilentClipping(page, `the facts at ${width}px`, '.card-facts-block')
    // What the task may move to is the workflow's, and so is the state it is in.
    await state.locator('.card-state').click()
    await expect(page.getByRole('option', { name: 'В работе' })).toBeVisible()
    await expect(page.getByRole('option', { name: 'Ждёт' })).toHaveCount(0)
  })

  test(`a free task names the commits left off main at ${width}px`, async ({ page }, info) => {
    const drawer = await open(page, width, 'free')
    await page.screenshot(shot(info, `card-free-${width}.png`))
    await expect(drawer.locator('[data-hindrance]')).toHaveText([
      '2 коммита не в основной ветке · ветка report-draft · прежний исполнитель: claude',
    ])
    await expectNoSilentClipping(page, `the facts at ${width}px`, '.card-facts-block')
    await drawer.getByRole('tab', { name: /Связи/u }).click()
    const rows = drawer.locator('[data-commit]')
    await expect(rows).toHaveCount(3)
    await expect(rows.locator('[data-unmerged]')).toHaveText([
      'не в main · ветка report-draft',
      'не в main · ветка report-draft',
    ])
    await page.screenshot(shot(info, `card-free-commits-${width}.png`))
    await expectNoSilentClipping(page, `the commits at ${width}px`, '.commits')
  })
}
