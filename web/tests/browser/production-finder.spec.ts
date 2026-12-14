import { expect } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { frames } from './frames.ts'
import { expectNoSilentClipping } from './overflow.ts'
import {
  attachedDataScopeId,
  attachedSpaceRef,
  spaceRef,
  spaceScope,
  workItem,
  workItemRef,
} from './planningFixtures.ts'
import { test } from './test.ts'

type Row = { reference: string; title: string; writable: boolean }

/** One finder row; `n` keeps each row's identity distinct. */
function finderRow({ reference, title, writable }: Row, n: number) {
  return {
    target: {
      space_ref: writable ? spaceRef : attachedSpaceRef,
      reference,
      writable,
    },
    item: {
      work_item_id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`,
      planning_space_id: workItem.planning_space_id,
      reference,
      title,
      state: { name: n % 2 ? 'Dev' : 'Backlog' },
      open: true,
      container_state: null,
      claim_ref: '',
    },
  }
}

const LONG_TITLE =
  'Read an attached planning store that an older build wrote without migrating it, and name every scope the read had to skip instead of dropping it'

test('the task finder opens an exact hit on Enter and keeps every state legible', async ({
  page,
}, testInfo) => {
  await installBackend(page)
  type Mode = 'results' | 'empty' | 'partial-empty' | 'failed' | 'loading'
  let mode: Mode = 'results'
  let release: (() => void) | undefined
  await page.route('**/api/modules/planning/search?*', async (route) => {
    const params = new URL(route.request().url()).searchParams
    const query = params.get('q') ?? ''
    const limit = Number(params.get('limit') ?? 50)
    const continuation = params.get('after') === 'test-next-page'
    if (mode === 'failed')
      return route.fulfill({
        status: 409,
        json: { error: { code: 'unavailable', message: 'project_registry_unavailable' } },
      })
    if (mode === 'loading') await new Promise<void>((done) => (release = done))
    const rows =
      mode === 'results' || mode === 'loading'
        ? [
            finderRow(
              {
                reference: workItemRef.reference,
                title: LONG_TITLE,
                writable: true,
              },
              1,
            ),
            finderRow(
              {
                reference: workItemRef.reference,
                title: `Attached copy: ${LONG_TITLE}`,
                writable: false,
              },
              2,
            ),
            ...Array.from({ length: 6 }, (_, index) =>
              finderRow(
                {
                  reference: `MAIN-${300 + index}`,
                  title: `Follows up ${workItemRef.reference}`,
                  writable: true,
                },
                3 + index,
              ),
            ),
          ]
        : []
    return route.fulfill({
      json: {
        interface_version: 'valkama-planning-search',
        query,
        limit,
        has_more: mode === 'results' && !continuation,
        next_cursor: mode === 'results' && !continuation ? 'test-next-page' : null,
        items: continuation
          ? [
              finderRow(
                { reference: 'MAIN-999', title: 'Match on the next page', writable: true },
                9,
              ),
            ]
          : rows,
        coverage: [
          { space_ref: spaceRef, status: 'searched', reason: null },
          ...(mode === 'empty'
            ? []
            : [
                {
                  space_ref: { data_scope_id: attachedDataScopeId, space_key: 'AWAY' },
                  status: 'unavailable',
                  reason: 'store_not_attached',
                },
              ]),
        ],
      },
    })
  })
  const shot = (name: string) =>
    page.screenshot({ path: testInfo.outputPath(`w-search-${name}.png`) })
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(
      serializePlatformRoute({
        module_id: 'planning',
        scope: spaceScope,
      }),
    )
    await expect(page.locator('.work-item-board')).toBeVisible()
    await page.keyboard.press('Control+k')
    const dialog = page.getByRole('dialog', { name: 'Tasks and actions', exact: true })
    const search = dialog.getByRole('combobox')
    const status = dialog.getByRole('status')
    await expect(status).toHaveText(
      'Enter a reference or words from the task, discussion or answers.',
    )
    // The dialog fades in; a text check passes while it is still transparent.
    await page.evaluate(() =>
      Promise.all(document.getAnimations().map((animation) => animation.finished)),
    )
    await shot(`prompt-${width}`)

    mode = 'results'
    await search.fill(workItemRef.reference.toLowerCase())
    const first = dialog.getByRole('option').first()
    await expect(first).toContainText(LONG_TITLE)
    await expect(first).toHaveAttribute('data-highlighted', '')
    await expect(status).toContainText('Store not attached: AWAY')
    const more = dialog.getByRole('button', { name: 'Show more matches' })
    await expect(more).toBeVisible()
    // The search field stays where it was while the rows come and go.
    const fieldBox = await search.boundingBox()
    await expectNoSilentClipping(page, `Finder results at ${width}px`)
    await shot(`results-${width}`)
    await dialog.getByRole('option').nth(2).hover()
    await expect(dialog.getByRole('option').nth(2)).toHaveAttribute('data-highlighted', '')
    await shot(`hover-${width}`)
    await more.focus()
    await page.keyboard.press('Enter')
    await expect(search).toHaveValue(workItemRef.reference.toLowerCase())
    await expect(search).toBeFocused()
    await expect(status).toContainText('9 matches shown.')
    await expect(first).toContainText(LONG_TITLE)
    await expect(dialog.getByRole('option').last()).toContainText('Match on the next page')
    await expect(more).toBeHidden()

    mode = 'empty'
    await search.fill('nothing like it')
    await expect(status).toContainText('No matching tasks.')
    const emptyBox = await search.boundingBox()
    expect(emptyBox?.y).toBe(fieldBox?.y)
    await shot(`empty-${width}`)

    mode = 'partial-empty'
    await search.fill('nothing here either')
    await expect(status).toContainText('No matching tasks in the projects that were searched.')
    await expect(status).toContainText('Store not attached: AWAY')
    await shot(`partial-empty-${width}`)

    const typedReference = workItemRef.reference.toLowerCase()
    await search.fill(typedReference)
    await expect(status).toContainText(
      `Task ${workItemRef.reference} was not found in the projects searched.`,
    )
    const retryIncomplete = dialog.getByRole('button', { name: 'Retry search', exact: true })
    await retryIncomplete.focus()
    mode = 'results'
    await page.keyboard.press('Enter')
    await expect(first).toContainText(LONG_TITLE)
    await expect(search).toHaveValue(typedReference)
    await expect(search).toBeFocused()

    mode = 'failed'
    await search.fill('a failing search')
    await expect(status).toContainText('The project list could not be read')
    const retry = dialog.getByRole('button', { name: 'Retry search', exact: true })
    await expect(retry).toBeVisible()
    const retryBox = await retry.boundingBox()
    expect(retryBox?.width).toBeLessThan(width / 2)
    await expectNoSilentClipping(page, `Finder failure at ${width}px`)
    await shot(`failed-${width}`)
    // Keyboard only: Tab from the field reaches the mode choice and then Retry.
    mode = 'results'
    await search.focus()
    await page.keyboard.press('Tab')
    await expect(dialog.getByRole('radio', { name: 'Tasks', exact: true })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(retry).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(dialog.getByRole('option').first()).toBeVisible()

    mode = 'loading'
    // The request leaves after the debounce; hold it until it is in the route.
    const held = page.waitForRequest('**/api/modules/planning/search?*')
    await search.fill('a slow search')
    await held
    await expect(status).toContainText('Loading')
    await shot(`loading-${width}`)
    await expect.poll(() => release).toBeDefined()
    release?.()
    release = undefined
    await expect(dialog.getByRole('option').first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  }

  // Keyboard only: open, type the reference, press Enter while the search is
  // still out, and land on the item once the rows arrive. The answer is held,
  // so Enter cannot reach a row that is already there.
  mode = 'loading'
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.keyboard.press('Control+k')
  const dialog = page.getByRole('dialog', { name: 'Tasks and actions', exact: true })
  await expect(dialog.getByRole('combobox')).toBeFocused()
  const held = page.waitForRequest('**/api/modules/planning/search?*')
  await page.keyboard.type(workItemRef.reference)
  await held
  await expect(dialog.getByRole('status')).toContainText('Loading')
  await page.keyboard.press('Enter')
  await expect(dialog).toBeVisible()
  await expect.poll(() => release).toBeDefined()
  release?.()
  release = undefined
  await expect(dialog).toBeHidden()
  await expect(page).toHaveURL(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      entity: planningWorkItemEntity(workItemRef),
    }),
  )
})

// The keyboard path a reader uses all day: search, close, open again, type. The
// query kept from the first search must be replaced by the first keystroke.
for (const method of ['keyboard', 'pointer'] as const) {
  test(`a reopened finder forgets the previous ${method} command target`, async ({ page }) => {
    await installBackend(page)
    await page.route('**/api/modules/planning/search?*', (route) =>
      route.fulfill({
        json: {
          interface_version: 'valkama-planning-search',
          query: new URL(route.request().url()).searchParams.get('q'),
          limit: 50,
          has_more: false,
          next_cursor: null,
          items: [
            finderRow({ reference: workItemRef.reference, title: 'First task', writable: true }, 1),
            finderRow({ reference: 'MAIN-300', title: 'Second task', writable: true }, 2),
          ],
          coverage: [{ space_ref: spaceRef, status: 'searched', reason: null }],
        },
      }),
    )
    await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
    await expect(page.locator('.work-item-board')).toBeVisible()
    await page.keyboard.press('Control+k')
    const dialog = page.getByRole('dialog', { name: 'Tasks and actions', exact: true })
    const search = dialog.getByRole('combobox')
    await search.fill('task')
    const second = dialog.getByRole('option').nth(1)
    await expect(second).toBeVisible()
    if (method === 'keyboard') await page.keyboard.press('End')
    else await second.hover()
    await expect(second).toHaveAttribute('data-highlighted', '')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await page.keyboard.press('Control+k')
    await expect(dialog.getByRole('option').first()).toHaveAttribute('data-highlighted', '')
    await dialog.getByRole('radio', { name: 'Actions', exact: true }).click()
    await search.fill('>open')
    const command = dialog.getByRole('option').first()
    await expect(command).toHaveAttribute('aria-disabled', 'true')
    await expect(command).not.toContainText('MAIN-300')
    await page.keyboard.press('Enter')
    await expect(dialog).toBeVisible()
    await dialog.getByRole('radio', { name: 'Tasks', exact: true }).click()
    await expect(search).toHaveValue('task')
    await expect(dialog.getByRole('option').first()).toBeVisible()
    await search.click()
    await page.keyboard.press('Home')
    await dialog.getByRole('radio', { name: 'Actions', exact: true }).click()
    await search.fill('>open')
    await expect(command).toBeEnabled()
    await expect(command).toContainText(workItemRef.reference)
    await page.keyboard.press('Enter')
    await expect(dialog).toBeHidden()
    await expect(page.locator('[data-workspace-card]')).toBeVisible()
  })
}

test('a reopened finder replaces the query it kept when the reader types', async ({ page }) => {
  await installBackend(page)
  await page.route('**/api/modules/planning/search?*', (route) =>
    route.fulfill({
      json: {
        interface_version: 'valkama-planning-search',
        query: workItemRef.reference,
        limit: 50,
        has_more: false,
        items: [
          finderRow(
            {
              reference: workItemRef.reference,
              title: LONG_TITLE,
              writable: true,
            },
            1,
          ),
        ],
        coverage: [{ space_ref: spaceRef, status: 'searched', reason: null }],
      },
    }),
  )
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
    }),
  )
  await expect(page.locator('.work-item-board')).toBeVisible()
  await page.keyboard.press('Control+k')
  const dialog = page.getByRole('dialog', { name: 'Tasks and actions', exact: true })
  const search = dialog.getByRole('combobox')
  await expect(search).toBeFocused()
  await page.keyboard.type(workItemRef.reference)
  await expect(dialog.getByRole('option').first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()

  await page.keyboard.press('Control+k')
  await expect(search).toBeFocused()
  await expect(search).toHaveValue(workItemRef.reference)
  await page.keyboard.type('MAIN-7')
  await expect(search).toHaveValue('MAIN-7')
})

// The finder's top edge must not cut a label of the workspace bar it covers:
// the labels sit at 9px and below at every width, so the edge stays above them.
test('the finder top edge crosses no label behind it at 1440, 1024 and 390 wide', async ({
  page,
}) => {
  await installBackend(page)
  for (const [width, height] of [
    [1440, 900],
    [1024, 768],
    [390, 900],
  ] as const) {
    await page.setViewportSize({ width, height })
    await page.goto(
      serializePlatformRoute({
        module_id: 'planning',
        scope: spaceScope,
      }),
    )
    await expect(page.locator('.work-item-board')).toBeVisible()
    await page.keyboard.press('Control+k')
    const dialog = page.getByRole('dialog', { name: 'Tasks and actions', exact: true })
    await expect(dialog.getByRole('combobox')).toBeFocused()
    // The dialog steps up into place; its edge is measured once it has settled,
    // not while the entrance still moves it through the chrome.
    await expect
      .poll(async () => {
        const first = JSON.stringify(await dialog.boundingBox())
        await frames(page.locator(':root'))
        const animations = await page.evaluate(() => document.getAnimations().length)
        return animations === 0 && first === JSON.stringify(await dialog.boundingBox())
      })
      .toBe(true)
    const edge = await dialog.boundingBox()
    expect(edge, `finder box at ${width}px`).not.toBeNull()
    const crossed = await page.evaluate(
      (box) => {
        const modal = document.querySelector('[aria-modal="true"]')
        const found: string[] = []
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (!node.textContent?.trim() || modal?.contains(node.parentElement ?? null)) continue
          const range = document.createRange()
          range.selectNodeContents(node)
          for (const line of range.getClientRects()) {
            const acrossEdge = line.top < box.y && line.bottom > box.y
            const beside = line.right > box.x && line.left < box.x + box.width
            if (acrossEdge && beside) found.push(node.textContent.trim())
          }
        }
        return found
      },
      edge as NonNullable<typeof edge>,
    )
    expect(crossed, `labels under the finder top edge at ${width}px`).toEqual([])
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  }
})

test.describe('in Russian', () => {
  test.use({ locale: 'ru-RU' })

  test('the finder names a skipped project in plain Russian at 390px', async ({
    page,
  }, testInfo) => {
    await installBackend(page)
    await page.route('**/api/modules/planning/search?*', (route) =>
      route.fulfill({
        json: {
          interface_version: 'valkama-planning-search',
          query: workItemRef.reference,
          limit: 50,
          has_more: true,
          next_cursor: 'test-next-page',
          items: [
            finderRow(
              {
                reference: workItemRef.reference,
                title: LONG_TITLE,
                writable: true,
              },
              1,
            ),
          ],
          coverage: [
            { space_ref: spaceRef, status: 'searched', reason: null },
            {
              space_ref: { data_scope_id: attachedDataScopeId, space_key: 'AWAY' },
              status: 'unavailable',
              reason: 'store_not_attached',
            },
          ],
        },
      }),
    )
    await page.setViewportSize({ width: 390, height: 900 })
    await page.goto(
      serializePlatformRoute({
        module_id: 'planning',
        scope: spaceScope,
      }),
    )
    await expect(page.locator('.work-item-board')).toBeVisible()
    await page.keyboard.press('Control+k')
    const dialog = page.getByRole('dialog', { name: 'Задачи и действия', exact: true })
    await dialog.getByRole('combobox').fill(workItemRef.reference)
    const status = dialog.getByRole('status')
    await expect(status).toContainText('Проверены не все проекты')
    await expect(status).toContainText('Хранилище не подключено: AWAY')
    await expect(dialog.getByRole('button', { name: 'Показать ещё совпадения' })).toBeVisible()
    await expect(dialog.getByRole('option').first()).toHaveAttribute('data-highlighted', '')
    await expectNoSilentClipping(page, 'Russian finder at 390px')
    await page.screenshot({ path: testInfo.outputPath('w-search-ru-results-390.png') })
  })
})
