/**
 * A mistaken bulk edit is taken back whole after its window has closed and the page has been
 * read again. Through the real board, against a server that keeps each task's revision: a task
 * somebody changed since is read afresh, one that changes under the return is read once more,
 * and a priority changed later stays, named with its reason.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { installBackend } from './backend.ts'
import { openBoard } from './boardPage.ts'
import { brief, serveSpace, stateOf } from './longSpace.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { spaceRef, spaceScope, workItem } from './planningFixtures.ts'
import { itemAnswer } from './servedAnswers.ts'
import { test } from './test.ts'

interface Task {
  labels: string[]
  priority: string
  revision: number
}
interface Edit {
  expected_revision: number
  id: string
  labels_add?: string[]
  labels_remove?: string[]
  priority?: string
}

const conflict = {
  status: 409,
  json: { error: { code: 'revision_conflict', message: 'The task changed' } },
}

/**
 * Five tasks whose labels and priority the server keeps. `races` holds what somebody else writes
 * to a task just ahead of the next write to it, once.
 */
async function serveFive(page: Page) {
  const items = Array.from({ length: 5 }, (_, index) =>
    brief(101 + index, stateOf(0), { labels: ['kept'], priority: 'low', revision: 3 }),
  )
  const tasks = new Map<string, Task>(
    items.map((item) => [item.reference, { labels: ['kept'], priority: 'low', revision: 3 }]),
  )
  const races = new Map<string, Partial<Task>>()
  const change = (reference: string, fields: Partial<Task>) => {
    const task = tasks.get(reference)
    if (!task) throw new Error('Unknown task')
    tasks.set(reference, { ...task, ...fields, revision: task.revision + 1 })
  }
  const record = (item: (typeof items)[number]) => ({
    ...workItem,
    work_item_id: item.work_item_id,
    reference: item.reference,
    number: item.number,
    title: item.title,
    ...tasks.get(item.reference),
  })
  await serveSpace(page, items)
  await page.route('**/api/planning/work-item/reviewed-field', async (route) => {
    const edit = route.request().postDataJSON() as Edit
    const item = items.find((one) => one.work_item_id === edit.id)
    if (!item) throw new Error('Unknown write target')
    const race = races.get(item.reference)
    races.delete(item.reference)
    if (race) change(item.reference, race)
    const task = tasks.get(item.reference)
    if (task?.revision !== edit.expected_revision) return route.fulfill(conflict)
    const left = task.labels.filter((label) => !edit.labels_remove?.includes(label))
    tasks.set(item.reference, {
      labels: [...left, ...(edit.labels_add ?? [])],
      priority: edit.priority ?? task.priority,
      revision: task.revision + 1,
    })
    return route.fulfill({ json: record(item) })
  })
  await page.route('**/api/modules/planning/work-item?*', (route) => {
    const reference = new URL(route.request().url()).searchParams.get('reference') ?? ''
    const item = items.find((one) => one.reference === reference)
    if (!item) return route.fulfill({ status: 404, json: {} })
    return route.fulfill({
      json: itemAnswer(spaceScope, { reference, space_ref: spaceRef }, record(item)),
    })
  })
  return { change, races, tasks }
}

for (const width of [390, 1440]) {
  test(`one press returns a pass over five tasks after a reload at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 860 })
    await installBackend(page)
    const { change, races, tasks } = await serveFive(page)
    await openBoard(page, { group: 'none', sort: 'reference' })
    const named = (name: string) => page.getByRole('button', { name, exact: true })
    await named('Bulk edit tasks…').click()
    await named('Open matches (5)').click()
    await named('Choose action (5)').click()
    await page.keyboard.type('mistake')
    await page.getByRole('combobox', { name: 'Priority', exact: true }).click()
    await page.getByRole('option', { name: 'Urgent' }).click()
    await named('Preview (5)').click()
    const edit = page.getByRole('dialog', { name: 'Bulk edit tasks' })
    await expect(edit.getByText('Add the label “mistake”: 5 tasks')).toBeVisible()
    await expect(edit.getByText('Priority “Urgent”: 5 tasks')).toBeVisible()
    await named('Apply (5)').click()
    await expect(edit.getByRole('listitem').filter({ hasText: 'Saved' })).toHaveCount(5)
    expect([...tasks.values()]).toEqual(
      Array.from({ length: 5 }, () => ({
        labels: ['kept', 'mistake'],
        priority: 'urgent',
        revision: 4,
      })),
    )
    await edit.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(edit).toBeHidden()

    await page.reload()
    const strip = page.getByRole('region', { name: 'Undo the bulk edit' })
    await expect(strip).toContainText('The bulk edit changed 5 tasks.')
    await expect(strip.getByRole('button', { name: 'Undo all (5)' })).toBeInViewport({ ratio: 1 })
    await expectNoSilentClipping(page, 'the bulk undo strip', '.workspace')

    change('MAIN-102', { priority: 'high' })
    change('MAIN-103', { labels: ['kept', 'mistake', 'theirs'] })
    races.set('MAIN-104', { labels: ['kept', 'mistake', 'late'] })
    await strip.getByRole('button', { name: 'Undo all (5)' }).click()
    const undo = page.getByRole('dialog', { name: 'Undo the bulk edit' })
    await expect(undo.getByRole('status')).toContainText('Undone: 4 of 5')
    await expect(undo.getByRole('listitem')).toHaveCount(1)
    await expect(undo.getByRole('listitem')).toContainText('MAIN-102')
    await expect(undo.getByRole('listitem')).toContainText('It stays “High”.')
    const left = [...tasks.values()].map(
      ({ labels, priority }) => `${labels.join(',')} ${priority}`,
    )
    expect(left).toEqual(['kept low', 'kept high', 'kept,theirs low', 'kept,late low', 'kept low'])
    await undo.getByRole('button', { name: 'Close', exact: true }).last().click()
    await expect(undo).toBeHidden()
    await expect(strip).toHaveCount(0)
    await expect(named('Bulk edit tasks…')).toBeFocused()
  })
}
