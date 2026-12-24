/** A slow, long record remains readable within its own dialog on either screen. */
import { expect } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { deferred } from '../fixtures/workItem.ts'
import { installBackend } from './backend.ts'
import { serve, smallChain, withDiscoveries } from './chainFixtures.ts'
import { requestedShot } from './keptShots.ts'
import { watchLoading } from './loadingWatch.ts'
import { memorySearch } from './memoryFixtures.ts'
import { spaceScope, workItem, workItemRef } from './planningFixtures.ts'
import { cardAnswer, memoryCard, memoryRecord, PARAGRAPHS } from './served/cards.ts'
import { test } from './test.ts'

for (const width of [390, 1440]) {
  test(`open the text from the Memory tab and return to the same attachment at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await installBackend(page)
    await page.route('**/api/modules/planning/work-item?*', (route) =>
      route.fulfill({ json: memoryCard }),
    )
    const release = deferred<void>()
    await page.route('**/api/memory/record?*', async (route) => {
      await release.promise
      await route.fulfill({ json: memoryRecord })
    })
    await page.goto(
      serializePlatformRoute({
        module_id: 'planning',
        scope: spaceScope,
        entity: planningWorkItemEntity(workItemRef),
      }),
    )
    await page.getByRole('tab', { name: /Memory/iu }).click()
    const link = page.getByRole('button', { name: memoryRecord.id, exact: true })
    await expect(link).toBeVisible()
    const sampled = await watchLoading(page)
    await link.click()
    const panel = page.getByRole('dialog', { name: 'Memory', exact: true })
    await expect(panel).toContainText('Release decision')
    await expect
      .poll(async () => {
        const { spans } = await sampled()
        return spans.length
      })
      .toBeGreaterThan(0)
    release.resolve()
    const body = panel.locator('[data-part="dialog-body"]')
    await expect(
      body.getByText('Keep the previous copy until verification finishes.', { exact: true }),
    ).toBeVisible()
    await expect(body.getByText(/^Paragraph \d+\.$/u)).toHaveCount(39)
    const bounds = await body.evaluate((node) => ({
      across: node.scrollWidth - node.clientWidth,
      down: node.scrollHeight - node.clientHeight,
    }))
    expect(bounds.across).toBeLessThanOrEqual(1)
    expect(bounds.down).toBeGreaterThan(0)
    await requestedShot(page, `memory-${width}`)
    // Text in the DOM can still sit under the dialog edge. Read past the long unbroken word.
    await body.evaluate((node) => {
      node.scrollTop = node.scrollHeight
    })
    await expect(body.getByText(/attached by writer/u)).toBeInViewport({ ratio: 1 })
    const text = body.getByText(/x{240}/u)
    const lastLineReached = await text.evaluate((copy) => {
      const range = document.createRange()
      range.selectNodeContents(copy)
      const last = Array.from(range.getClientRects()).at(-1)
      return (
        last !== undefined &&
        copy.contains(document.elementFromPoint(last.x + last.width / 2, last.y + last.height / 2))
      )
    })
    expect(lastLineReached).toBe(true)
    await requestedShot(page, `memory-end-${width}`)
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    await expect(link).toBeFocused()
  })
}

const readings = [
  {
    locale: 'ru-RU',
    width: 390,
    memory: 'Память',
    relations: 'Связи',
    lane: 'Показать только ветку MAIN-264',
    selected: 'Ветка MAIN-264: показать все ветки',
    query: 'Искать в знаниях',
    attached: 'Прикреплено',
    matches: 'Найденные документы проекта 1',
    sources: 'Вложения из раздела «Связи» 2',
    evidence: 'Свидетельства Прикреплено 4 · Из них сессий 2',
    related: 'Связанная работа Элементов 1 · Связей 2',
  },
  {
    locale: 'en-US',
    width: 1440,
    memory: 'Memory',
    relations: 'Relations',
    lane: 'Show only lane MAIN-264',
    selected: 'Lane MAIN-264: show every lane',
    query: 'Search knowledge',
    attached: 'Attached',
    matches: 'Matching project documents 1',
    sources: 'Attachments also shown in Relations 2',
    evidence: 'Evidence Attached 4 · Sessions included 2',
    related: 'Related work Items 1 · Links 2',
  },
] as const

for (const words of readings) {
  test.describe(`sources at ${words.width}px`, () => {
    test.use({ locale: words.locale })

    test('a branch and a matching attachment survive a visit to the same evidence', async ({
      page,
    }) => {
      await page.setViewportSize({ width: words.width, height: 900 })
      await installBackend(page)
      const { chain, items, edges } = smallChain()
      await serve(page, chain, items, edges)
      const document = memorySearch.results[0]
      const entry = { author: 'writer', at: workItem.updated_at }
      const card = cardAnswer({
        kind: 'goal',
        state: null,
        container_state: 'in_progress',
        description: PARAGRAPHS,
        refs: [
          { ...entry, kind: 'memory', value: memoryRecord.id, label: 'Release decision' },
          { ...entry, kind: 'memory', value: document.external_id, label: document.label },
          ...['review', 'delivery'].map((value) => ({
            ...entry,
            kind: 'session',
            value,
            label: value,
          })),
        ],
        links: [...workItem.links, { ...workItem.links[0], kind: 'relates-to' }],
      })
      await page.route('**/api/modules/planning/work-item?*', (route) =>
        route.fulfill({ json: card }),
      )
      await page.goto(
        serializePlatformRoute({
          module_id: 'planning',
          scope: spaceScope,
          entity: planningWorkItemEntity(workItemRef),
        }),
      )
      const tab = (name: string) => page.getByRole('tab', { name, exact: true }).click()
      const heading = (name: string) => page.getByRole('heading', { name, exact: true })
      await tab(words.relations)
      await withDiscoveries(page)
      await expect(page.getByRole('slider')).toHaveCount(2)
      await page.getByRole('button', { name: words.lane }).click()
      const selected = page.getByRole('button', { name: words.selected })
      await expect(selected).toBeVisible()
      await tab(words.memory)
      await expect(heading(words.sources)).toBeVisible()
      const query = page.getByRole('textbox', { name: words.query })
      await query.fill('ratchet')
      await query.press('Enter')
      await expect(heading(words.matches)).toBeVisible()
      await expect(page.getByRole('button', { name: words.attached, exact: true })).toBeDisabled()
      await tab(words.relations)
      await expect(query).toHaveCount(0)
      await expect(heading(words.related)).toBeVisible()
      await expect(heading(words.evidence)).toBeVisible()
      await expect(page.getByRole('button', { name: memoryRecord.id, exact: true })).toHaveCount(1)
      await expect(page.getByText(document.external_id, { exact: true })).toHaveCount(1)
      await tab(words.memory)
      await expect(query).toHaveValue('ratchet')
      await expect(heading(words.matches)).toBeVisible()
      await tab(words.relations)
      await expect(selected).toBeVisible()
    })
  })
}
