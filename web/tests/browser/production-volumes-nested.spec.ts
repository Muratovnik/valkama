/** The label of a task under a stage survives selection and a fresh load of the link. */
import { expect } from '@playwright/test'

import { parsePlatformRoute, serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { goalRow, volumesAnswer } from '../support/volumesDouble.ts'
import { installBackend } from './backend.ts'
import { spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'

const nested = `nested-${'w'.repeat(56)}🍵`

function report(filtered: boolean) {
  const total = filtered ? 1 : 3
  const baselineAbsent = filtered ? ('filtered' as const) : null
  const stage = goalRow({
    reference: 'MAIN-11',
    kind: 'stage',
    parent: 'MAIN-10',
    total,
    baselineAbsent,
  })
  return volumesAnswer({
    categories: { ready: total },
    goals: [goalRow({ reference: 'MAIN-10', children: [stage], total, baselineAbsent })],
    taskLabels: [nested],
    filter: filtered ? { kinds: [], labels: [nested] } : null,
  })
}

test('the filter offers a label found only inside a stage and the link restores its result', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await installBackend(page)
  const queries: string[][] = []
  await page.route('**/api/planning/volumes?*', async (route) => {
    const labels = new URL(route.request().url()).searchParams.getAll('label')
    queries.push(labels)
    await route.fulfill({ json: report(labels.includes(nested)) })
  })
  await page.goto(serializePlatformRoute({ module_id: 'volumes', scope: spaceScope }))
  const ready = page.locator('[data-number="ready"] [data-part="figure"]')
  await expect(ready).toHaveText('3')
  await page.getByRole('combobox', { name: 'Find a goal or filter tasks' }).click()
  await page.getByRole('option', { name: 'Label', exact: true }).click()
  const choice = page.getByRole('option', { name: nested, exact: true })
  await expect(choice).toBeVisible()
  await page.screenshot({ path: info.outputPath('nested-label.png') })
  await choice.click()
  await expect(ready).toHaveText('1')
  expect(queries.at(-1)).toEqual([nested])
  expect(parsePlatformRoute(new URL(page.url())).state?.label).toBe(nested)
  const before = queries.length
  await page.reload()
  await expect(ready).toHaveText('1')
  expect(queries.length).toBeGreaterThan(before)
  expect(queries.at(-1)).toEqual([nested])
  await expect(page.locator('[data-filter-chip]')).toHaveText([`Label: ${nested}`])
})
