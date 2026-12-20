import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { planningSpaceEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { requestList } from '../support/inputRequests.ts'
import { installBackend } from './backend.ts'
import { IN_VSCODE } from './openSessionFixtures.ts'
import { globalScope, planningReadyFor, shellSpaceFor, spaceRef } from './planningFixtures.ts'
import { asked, installQuestions } from './questionBackend.ts'
import { test } from './test.ts'

async function openDirectory(page: Page) {
  const other = { ...spaceRef, space_key: 'NEXT' }
  const spaces = [spaceRef, other].map((space) => ({
    ...shellSpaceFor(space),
    name: space.space_key,
  }))
  await installBackend(page, { contextSpaces: spaces })
  const main = asked({
    prompt: 'Main decision?',
    session_id: IN_VSCODE,
    author_session: { client: 'claude', session_id: IN_VSCODE, title: 'Review notes' },
  })
  const next = asked({
    prompt: 'Next decision?',
    request_id: '88888888-8888-4888-8888-888888888888',
    reference: 'NEXT-3',
    work_item_id: '55555555-5555-4555-8555-555555555555',
  })
  next.target = { space_ref: other, reference: 'NEXT-3', writable: true }
  const { writes, entries } = await installQuestions(page, [main, next])
  await page.route('**/api/modules/planning/requests?*', (route) => {
    const params = new URL(route.request().url()).searchParams
    const key = params.has('other_spaces') ? null : params.get('space_key')
    const items = entries.filter(
      (item) =>
        (!key || item.target.space_ref.space_key === key) && item.request.status === 'pending',
    )
    return route.fulfill({ json: { ...requestList(items), coverage: [] } })
  })
  await page.route('**/api/platform/planning?*', (route) => {
    const directory = planningReadyFor()
    directory.spaces = spaces.map(({ space_key, name }) => {
      const [row] = planningReadyFor({ ...spaceRef, space_key }).spaces
      if (!row) throw new Error('Missing space')
      return { ...row, title: name, numbers: { ...row.numbers, waiting_owner: 1 } }
    })
    return route.fulfill({
      json: {
        interface_version: 'valkama-planning',
        scope: globalScope,
        state: { interface_version: 'valkama-ui-state', status: 'ready', payload: directory },
      },
    })
  })
  await page.route('**/api/session?*', (route) =>
    route.fulfill({
      json: {
        kind: 'session',
        resolved: true,
        session: IN_VSCODE,
        value: IN_VSCODE,
        client_family: 'claude',
        work_item: main.target.reference,
        space_root: { resource_ref: planningSpaceEntity(spaceRef) },
      },
    }),
  )
  await page.route('**/api/session-transcript?*', (route) =>
    route.fulfill({
      json: {
        state: 'ready',
        after: 'latest',
        before: null,
        live: false,
        skipped: 0,
        entries: [{ id: 'one', kind: 'user', text: 'Discuss the route' }],
      },
    }),
  )
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: globalScope }))
  return { writes, next }
}

for (const sample of [
  {
    locale: 'ru',
    width: 390,
    title: 'Ждут моего ответа',
    home: 'Пространства',
    back: 'Вернуться к вопросам',
    send: 'Отправить',
  },
  {
    locale: 'en',
    width: 1280,
    title: 'Needs my answer',
    home: 'Spaces',
    back: 'Back to questions',
    send: 'Send',
  },
] as const) {
  test(`an explicit space replaces the conversation's queue and keeps its draft in ${sample.locale}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: sample.width, height: 844 })
    await page.addInitScript((lang) => localStorage.setItem('valkama-locale', lang), sample.locale)
    const { writes, next } = await openDirectory(page)
    const hub = page.getByRole('dialog', { name: sample.title })
    const questions = async (key: string) => {
      await page.getByRole('button', { name: new RegExp(sample.title, 'u') }).press('Enter')
      await hub.getByRole('combobox').first().press('Enter')
      await page
        .getByRole('option', {
          name: new RegExp(`^(?:Questions in |Вопросы в пространстве «)${key}»?$`, 'u'),
        })
        .click()
    }
    const author = hub.getByRole('button', { name: /Review notes/u })
    const draft = hub.getByRole('radio', { name: 'Keep the comments', exact: true })
    await questions('MAIN')
    await draft.press('Space')
    await expect(draft).toBeChecked()
    await author.press('Enter')
    await page.getByRole('button', { name: sample.back }).press('Enter')
    await expect(draft).toBeChecked()
    await author.press('Enter')
    await expect(hub).toBeHidden()
    await page.getByRole('tab', { name: sample.home, exact: true }).press('Enter')
    await questions('NEXT')
    await expect(hub.getByText('Next decision?')).toBeVisible()
    await expect(hub.locator('[data-request-waiting]')).toHaveCount(1)
    await expect(draft).not.toBeChecked()
    await hub.getByRole('radio', { name: 'Move them', exact: true }).press('Space')
    await hub.getByRole('button', { name: sample.send, exact: true }).press('Enter')
    await expect
      .poll(() => writes)
      .toMatchObject([
        {
          action: 'answer',
          body: { id: next.request.request_id, space_key: 'NEXT', answers: { route: 'move' } },
        },
      ])
    await page.keyboard.press('Escape')
    await questions('MAIN')
    await expect(hub.getByText('Main decision?')).toBeVisible()
    await expect(draft).toBeChecked()
  })
}
