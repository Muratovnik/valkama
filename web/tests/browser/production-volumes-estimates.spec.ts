/**
 * The done work estimates are judged by, drawn in the real app from a store of many labels. The
 * oracle is DESIGN.md («Volumes»): the table begins with ten rows, so what stands under it is near;
 * a row that opens keeps its name on the line of its figures and its row as tall as one that does
 * not; on a phone the columns come down to their longest words, so all stand in the frame, and no name
 * breaks inside a word.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import type { Volumes } from '@/shared/api/volumesReadApi.ts'

import { volumesAnswer } from '../support/volumesDouble.ts'
import { installBackend } from './backend.ts'
import { spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'

type Row = Volumes['estimates']['rows'][number]
const spread = (median: number) => ({ median, q1: median, q3: median, mean: median })
const row = (at: number, tasks: number, label: string | null): Row => ({
  level: label === null ? 'project_kind' : 'project_kind_label',
  project: {
    id: `workbench-${at}`,
    name: `Service workbench ${at}`,
    unknown: false,
    combinations: null,
  },
  space: null,
  kind: 'improvement',
  label,
  tasks,
  agent_seconds: spread(55 * 60),
  tokens_anew: spread(842_800),
  estimated_api_cost_usd: spread(1),
})
/** Thirty projects, the last with no label, each other with six labels of enough tasks and forty of one. */
const ROWS = Array.from({ length: 30 }, (_, at) => [
  row(at, 100 - at, null),
  ...Array.from({ length: at === 1 ? 0 : 46 }, (__, label) =>
    row(at, label < 6 ? 20 : 1, `label-${label}`),
  ),
]).flat()

async function open(page: Page, width: number) {
  await installBackend(page)
  await page.route('**/api/planning/volumes?*', (route) =>
    route.fulfill({
      json: volumesAnswer({
        categories: { completed: 2565 },
        estimates: { min_basis: 5, basis: 2565, rows: ROWS },
      }),
    }),
  )
  await page.setViewportSize({ width, height: 900 })
  const state = { section: 'estimates' }
  await page.goto(serializePlatformRoute({ module_id: 'volumes', scope: spaceScope, state }))
  await page.evaluate(() => document.fonts.ready)
  return page.locator('.volumes-estimates')
}

/** Where the words of a row's name and of its first figure stand, and how tall the row is. */
const measured = (row: HTMLElement) => {
  const top = (part: string) => {
    const range = document.createRange()
    range.selectNodeContents(row.querySelector(part) as Element)
    return range.getBoundingClientRect().top
  }
  return {
    name: top(':is(th button span, th:not(:has(button)))'),
    figure: top('td'),
    tall: row.offsetHeight,
  }
}

test.use({ locale: 'ru-RU' })

test('the rows begin with ten, and one that opens stands as one that does not', async ({
  page,
}) => {
  const part = await open(page, 1440)
  const groups = part.locator('[data-level="project_kind"]')
  await expect(groups).toHaveCount(10)
  const [opens, plain] = [
    await groups.nth(0).evaluate(measured),
    await groups.nth(1).evaluate(measured),
  ]
  expect(Math.abs(opens.name - opens.figure)).toBeLessThanOrEqual(1)
  expect(opens.tall).toBe(plain.tall)

  await groups.nth(0).getByRole('button').press('Enter')
  await expect(part.locator('[data-level="project_kind_label"]')).toHaveCount(6)
  await expect(part).toContainText('Ещё 40 меток, где меньше 5 задач')
  await part.getByRole('button', { name: 'Показать все 30' }).click()
  await expect(groups).toHaveCount(30)
  await expect(groups.nth(10)).toBeFocused()
})

test('on a phone every column stands in the frame and no name breaks inside a word', async ({
  page,
}) => {
  const part = await open(page, 390)
  await expect(part.locator('[data-level="project_kind"]')).toHaveCount(10)
  const frame = part.locator('[data-region="table-frame"]')
  expect(await frame.evaluate((one) => one.scrollWidth - one.clientWidth)).toBe(0)
  const broken = await frame.evaluate((one) => {
    const walker = document.createTreeWalker(one, NodeFilter.SHOW_TEXT)
    const found: string[] = []
    for (let node = walker.nextNode(); node; node = walker.nextNode())
      for (const word of (node.textContent ?? '').matchAll(/[^\s/]+/gu)) {
        const range = document.createRange()
        range.setStart(node, word.index)
        range.setEnd(node, word.index + word[0].length)
        const lines = new Set([...range.getClientRects()].map(({ top }) => Math.round(top)))
        found.push(...[word[0]].filter(() => lines.size > 1))
      }
    return found
  })
  expect(broken).toEqual([])
})
