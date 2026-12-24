/**
 * The execution section and the launch form, against the whole built app.
 *
 * Its own file because it belongs to a different module than the shell journey
 * beside it, and because the shell spec had reached the line ceiling: a file
 * that keeps growing by unrelated cases is one nobody reads to the end.
 */
import { expect } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { namedSession } from '../support/sessionNames.ts'
import { installBackend } from './backend.ts'
import { workspaceConversation } from './conversationReading.ts'
import { enableExecutionTab, launchedSessionId } from './executionFixtures.ts'
import { heldWrites } from './heldWrite.ts'
import { restOn } from './openSessionPage.ts'
import { globalScope, spaceScope, workItemRef } from './planningFixtures.ts'
import { test } from './test.ts'
import { visibleCard } from './workspacePage.ts'

test.beforeEach(({ page }) => enableExecutionTab(page))

test('the execution section shows the attempt and the launch form is built per client', async ({
  page,
}) => {
  await installBackend(page)
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      state: { view: 'list' },
    }),
  )
  await page.locator('.work-item-list .list-open').first().click()
  const drawer = visibleCard(page)
  await expect(drawer).toBeVisible()
  await drawer.getByRole('tab', { name: /^Execution$/i }).click()

  // What the client claimed and what the checkout shows, side by side. The
  // second is the half a delivery is checked against, so it has to be there.
  await expect(drawer).toContainText('The route is dispatched')
  await expect(drawer).toContainText('3 files')
  await expect(drawer).toContainText('+42')

  await drawer.getByRole('button', { name: /Start an attempt/i }).click()
  const dialog = page.getByRole('dialog', { name: /Start an attempt/i })
  await expect(dialog).toBeVisible()
  // The directory comes from the registry that maps the space, not from a
  // remembered path or from wherever the platform happens to be running.
  await expect(dialog.getByLabel(/^Repository$/i)).toHaveValue('C:/work/valkama')

  // The effort list is the chosen client's, not a shared one: `max` is Claude
  // Code's highest setting and Codex refuses it, `minimal` is Codex's lowest
  // and Claude Code has none. One list would offer each client the other's.
  const effort = dialog.getByRole('combobox', { name: /^Effort$/i })
  await effort.click()
  await expect(page.getByRole('option', { name: 'max', exact: true })).toBeVisible()
  await expect(page.getByRole('option', { name: 'minimal', exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')

  // A client that is not installed stays in the chooser and says why, because
  // hiding it would say Valkama has never heard of it.
  await dialog.getByRole('combobox', { name: /^Client$/i }).click()
  await page.getByRole('option', { name: /codex/ }).click()
  await expect(dialog).toContainText('codex is not on PATH')
  await expect(dialog).toContainText('no switch that removes delegation')

  await effort.click()
  await expect(page.getByRole('option', { name: 'minimal', exact: true })).toBeVisible()
  await expect(page.getByRole('option', { name: 'max', exact: true })).toHaveCount(0)
  await page.keyboard.press('Escape')
  const start = dialog.getByRole('button', { name: 'Start', exact: true })
  await expect(start).toBeDisabled()
  const where = dialog.getByRole('combobox', { name: 'Where it runs' })
  await where.click()
  await page.getByRole('option', { name: 'WSL', exact: true }).click()
  await expect(dialog).not.toContainText('codex is not on PATH')
  await expect(dialog).toContainText('inside the distribution')
  await expect(start).toBeEnabled()
  await where.click()
  await page.getByRole('option', { name: 'Git worktree', exact: true }).click()
  await expect(dialog).toContainText('codex is not on PATH')
  await expect(start).toBeDisabled()
})

test('the memory section offers exactly what the provider says it can do', async ({ page }) => {
  await installBackend(page)
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      state: { view: 'list' },
    }),
  )
  await page.locator('.work-item-list .list-open').first().click()
  const drawer = visibleCard(page)
  await drawer.getByRole('tab', { name: /^Memory$/i }).click()

  await drawer.getByLabel(/Search knowledge/i).fill('ratchet')
  await drawer.getByRole('button', { name: /^Search$/i }).click()

  await expect(drawer.getByText('A ratchet only tightens.')).toBeVisible()
  const path = drawer.getByText('Searches C:/projects/sample/docs')
  await expect(path).toBeHidden()
  await drawer.getByRole('button', { name: 'Technical details' }).click()
  await expect(path).toBeVisible()
  const provider = drawer.getByText(/markdown-knowledge/u)
  await expect(provider).toBeVisible()
  await expect(provider).toContainText('memory.search')
  await expect(provider).not.toContainText('memory.write')
  await expect(drawer).toContainText('Store decision')
})

test('an old exact session link resolves its work, and its attempt opens the session', async ({
  page,
}) => {
  await installBackend(page, {
    sessionNames: [namedSession(launchedSessionId, { title: 'Launched run', client: 'codex' })],
    openPlan: () => ({
      target: { kind: 'session', session: launchedSessionId, agent: '' },
      surface: 'browser',
      client: 'codex',
      state: 'ended',
      place: { opened_in: 'app', opened_host: 'codex-app', source: 'recorded', first_open: false },
      opens: { opened_in: 'app', opened_host: 'codex-app', source: 'recorded', missed: '' },
      one_action: true,
      steps: [{ kind: 'open-link', scheme: 'codex', link: `codex://threads/${launchedSessionId}` }],
    }),
  })
  await page.goto(
    serializePlatformRoute({
      module_id: 'sessions',
      scope: globalScope,
      entity: { kind: 'session', session_id: launchedSessionId, client_family: 'codex' },
    }),
  )
  const drawer = visibleCard(page)
  await expect(drawer).toBeVisible()
  await expect(drawer).toContainText(workItemRef.reference)
  await drawer.getByRole('tab', { name: /^Execution$/i }).click()
  const attempt = drawer
    .getByRole('listitem')
    .filter({ hasText: /launched session/iu })
    .last()
  const session = await restOn(attempt, launchedSessionId)
  await session.getByRole('button', { name: /in Codex/u }).click()
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __opened?: string[] }).__opened))
    .toEqual([`codex://threads/${launchedSessionId}`])
  await expect(page).toHaveURL(/modules\/planning/)
})

test('an unlinked exact session is attached by a person naming the item', async ({ page }) => {
  const { attachCommands } = await installBackend(page)
  const id = '99999999-8888-4777-8666-555555555555'
  await page.goto(
    serializePlatformRoute({
      module_id: 'sessions',
      scope: globalScope,
      entity: { kind: 'session', session_id: id, client_family: 'claude' },
    }),
  )
  const reader = workspaceConversation(page, 'Session transcript')
  await expect(reader.getByRole('region', { name: 'Conversation' })).toBeVisible()
  await reader.getByRole('button', { name: 'Session details' }).click()
  const context = page.getByRole('dialog', { name: 'Session details', exact: true })
  await expect(context).toBeVisible()
  const field = context.getByRole('textbox', { name: 'Work item', exact: true })
  const confirm = context.getByRole('button', { name: 'Attach', exact: true })
  await field.fill('nonsense')
  await expect(confirm).toBeDisabled()
  await field.fill(workItemRef.reference.toLowerCase())
  await expect(confirm).toBeEnabled()
  await confirm.click()
  await expect.poll(() => attachCommands.length).toBe(1)
  expect(attachCommands[0]).toEqual({ work_item: workItemRef.reference, session_id: id })
})

test('a launch waits for confirmation and keeps the packet after an unreadable answer', async ({
  page,
}) => {
  await installBackend(page)
  const write = await heldWrites(page, '/api/execution/launch', (route) =>
    route.fulfill({ json: {} }),
  )
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      state: { view: 'list' },
    }),
  )
  await page.locator('.work-item-list .list-open').first().click()
  const drawer = visibleCard(page)
  await drawer.getByRole('tab', { name: 'Execution', exact: true }).click()
  await drawer.getByRole('button', { name: 'Start an attempt', exact: true }).click()

  const dialog = page.getByRole('dialog', { name: 'Start an attempt', exact: true })
  const task = dialog.getByRole('textbox', { name: 'Task', exact: true })
  await expect(
    dialog.getByText(
      /This starts a new session\. To continue an earlier session, open it in the client/u,
    ),
  ).toBeVisible()
  const model = dialog.getByLabel('Model', { exact: true })
  const start = dialog.getByRole('button', { name: 'Start', exact: true })
  const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true })
  const name = 'm'.repeat(120)
  const prompt = '- inspect\n\tif ready:\n    return "готово"\n'
  await task.fill('first\nsecond')
  await task.press('Control+a')
  await task.press('Control+c')
  await task.fill(prompt)
  await model.fill('my-model')
  await model.press('Control+a')
  await model.press('Control+v')
  await expect(model).toHaveValue('my-model')
  await expect(model).toHaveAccessibleDescription(/single line/u)
  await expect(start).toBeDisabled()
  await model.fill('')
  await model.press('Control+v')
  await expect(start).toBeDisabled()
  await model.press('Backspace')
  await expect(start).toBeEnabled()
  await model.click()
  await page.keyboard.insertText(`${name}x`)
  await expect(model).toHaveValue(`${name}x`)
  await expect(model).toHaveAttribute('aria-invalid', 'true')
  await expect(model).toHaveAccessibleDescription(/120 characters/)
  await expect(dialog.getByText('Shorten the text to 120 characters.')).toBeVisible()
  await expect(start).toBeDisabled()
  await model.fill(name)
  const repo = dialog.getByLabel('Repository', { exact: true })
  const folder = `C:/${'r'.repeat(508)}🟢`
  await repo.fill(`${folder}x`)
  await expect(repo).toHaveValue(`${folder}x`)
  await expect(repo).toHaveAccessibleDescription(/512 characters/u)
  await expect(start).toBeDisabled()
  await repo.press('Backspace')
  await expect(repo).toHaveValue(folder)
  await expect(start).toBeEnabled()
  const where = dialog.getByRole('combobox', { name: 'Where it runs' })
  await where.click()
  await page.getByRole('option', { name: 'Git worktree', exact: true }).click()
  const branch = dialog.getByLabel('Branch', { exact: true })
  const head = `${'a'.repeat(119)}🟢`
  await branch.fill(`${head}b`)
  await expect(branch).toHaveValue(`${head}b`)
  await expect(branch).toHaveAttribute('aria-invalid', 'true')
  await expect(start).toBeDisabled()
  await where.click()
  await page.getByRole('option', { name: 'WSL', exact: true }).click()
  const distro = dialog.getByLabel('Distribution', { exact: true })
  await distro.fill('w'.repeat(65))
  await expect(distro).toHaveValue('w'.repeat(65))
  await expect(distro).toHaveAttribute('aria-invalid', 'true')
  await expect(start).toBeDisabled()
  await where.click()
  await page.getByRole('option', { name: 'Git worktree', exact: true }).click()
  await expect(branch).toHaveValue(`${head}b`)
  await branch.fill(head)
  await expect(start).toBeEnabled()
  await start.click()

  await expect(cancel).toHaveCount(2)
  await expect(cancel.first()).toBeDisabled()
  await expect(cancel.last()).toBeDisabled()
  for (const field of [model, task, repo, where, branch]) await expect(field).toBeDisabled()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeVisible()
  await expect.poll(() => write.sent.length).toBe(1)
  write.release()
  expect(write.sent[0]).toMatchObject({
    model: name,
    prompt,
    branch: head,
    repo: folder,
    distro: '',
  })
  expect(write.sent[0]).not.toHaveProperty('resume', true)

  await expect(dialog.getByRole('alert')).toContainText('The result is unknown.')
  await expect(start).toBeDisabled()
  await expect(task).toHaveValue(prompt)
  await expect(task).toBeEnabled()
  await expect(model).toHaveValue(name)
  expect(write.sent).toHaveLength(1)

  const retry = await heldWrites(page, '/api/execution/launch', (route) =>
    route.fulfill({
      status: 422,
      json: { error: 'launch_refused', message: 'Client is unavailable.' },
    }),
  )
  retry.release()
  const reopen = drawer.getByRole('button', { name: 'Start an attempt', exact: true })
  await page.keyboard.press('Escape')
  await reopen.click()
  await expect(task).toHaveValue(prompt)
  await expect(start).toBeDisabled()
  await dialog.getByRole('button', { name: 'Check history' }).click()
  await expect(dialog).toBeHidden()
  await reopen.click()
  await expect(start).toBeDisabled()
  await dialog.getByRole('button', { name: 'Discard this draft' }).click()
  await expect(dialog).toBeHidden()
  expect(retry.sent).toEqual([])
  await reopen.click()
  await expect(task).toHaveValue('')
  await task.fill(prompt)
  await model.fill(name)
  await start.click()
  await expect(dialog.getByRole('alert')).toHaveText(
    'The launch was refused: Client is unavailable.',
  )
  expect(retry.sent).toHaveLength(1)
  expect(retry.sent[0]).toMatchObject({ model: name, prompt })
  await expect(start).toBeEnabled()
})
