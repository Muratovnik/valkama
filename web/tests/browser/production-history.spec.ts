import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { openCard as openDiscussion } from './editorPage.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'
import { EVIDENCE_REFS, sixtyEvents } from './served/cardParts.ts'
import { test } from './test.ts'
import { root } from './threadFixtures.ts'

/** A card of sixty claims by sixty agents, with the evidence attached to it. */
async function openCard(page: Page) {
  await installBackend(page, {
    events: sixtyEvents(),
    card: (card) => ({ ...card, refs: EVIDENCE_REFS }),
  })
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: spaceScope,
      entity: planningWorkItemEntity(workItemRef),
    }),
  )
  return page.locator('.drawer')
}

const historyWords = {
  en: {
    tab: 'History',
    reopened: 'Discussion reopened',
    author: 'Senior maintainer of the nightly export utility',
    search: 'Search the history',
    reply: 'Reply',
  },
  ru: {
    tab: 'История',
    reopened: 'Обсуждение возобновлено',
    author: 'Старший разработчик ежедневной выгрузки отчётов',
    search: 'Поиск в истории',
    reply: 'Ответить',
  },
} as const

for (const [width, height, language, colorScheme, zoom] of [
  [390, 844, 'ru', 'light', 1],
  [1280, 720, 'en', 'dark', 1],
  [1024, 420, 'ru', 'dark', 1],
  [1458, 820, 'en', 'light', 1.25],
  [1920, 1080, 'ru', 'dark', 1.5],
] as const) {
  test(`a past decision stays in History and its thread stays readable at ${width} × ${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ colorScheme })
    await page.addInitScript((lang) => localStorage.setItem('valkama-locale', lang), language)
    const words = historyWords[language]
    const { backend, drawer } = await openDiscussion(page)
    backend.item.comments.push(
      root(41, 'Export schedule', {
        author: words.author,
        awaits_reply: true,
        answered: false,
        wait_ended: true,
      }),
    )
    const identity = {
      agent_id: null,
      session_id: null,
      source: null,
      state: 'unconfirmed',
    } as const
    backend.item.events.push(
      {
        action: 'comment_resolved',
        author: 'Kim',
        at: '2026-08-13T10:00:00Z',
        detail: '41: Friday',
        identity,
      },
      {
        action: 'comment_reopened',
        author: 'Lee',
        at: '2026-08-13T11:00:00Z',
        detail: '41',
        identity,
      },
      {
        action: 'comment_resolved',
        author: 'Pat',
        at: '2026-08-13T12:00:00.654321Z',
        detail: '41: Monday',
        identity,
      },
    )
    await page.reload()
    await page.evaluate((scale) => {
      document.documentElement.style.zoom = String(scale)
    }, zoom)
    const discussion = drawer.locator('.thread-entry').filter({ hasText: 'Export schedule' })
    await expect(discussion.getByRole('button', { name: words.reply, exact: true })).toBeVisible()
    await expect(discussion.locator('.meta-after')).toHaveCount(0)
    await expect(
      discussion.getByRole('button', { name: /^(Resolve|Reopen|Разобрано|Снять отметку)$/u }),
    ).toHaveCount(0)
    await expect(discussion).not.toContainText('Monday')
    await drawer.getByRole('tab', { name: words.tab, exact: true }).click()
    const records = drawer.locator('[data-kind="event"]').filter({ hasText: 'Export schedule' })
    await expect(records).toHaveCount(3)
    // Each author stands once over the records made in a row, which are these one each.
    const runs = drawer.locator('[data-history-run]')
    for (const [said, author] of [
      ['Friday', 'Kim'],
      [words.reopened, 'Lee'],
      ['Monday', 'Pat'],
    ] as const) {
      const run = runs.filter({ has: page.locator('[data-kind="event"]', { hasText: said }) })
      await expect(run).toHaveCount(1)
      await expect(run.getByText(author, { exact: true })).toBeVisible()
    }
    await drawer.getByRole('searchbox', { name: words.search, exact: true }).fill('Friday')
    await expect(records).toHaveCount(1)
    await expect(records).toContainText('Friday')
    expect(
      await drawer.evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBeLessThanOrEqual(1)
  })
}

async function choose(field: Locator, query: string, label: string) {
  const page = field.page()
  await field.click()
  if (query) await page.getByRole('searchbox', { name: 'Author' }).fill(query)
  await page.getByRole('option', { name: label, exact: true }).click()
  await expect(field).toHaveText(label)
}

test('History searches options independently of the records and clears each choice', async ({
  page,
}) => {
  const card = await openCard(page)
  await card.getByRole('tab', { name: 'History', exact: true }).click()
  const search = card.getByRole('searchbox', { name: 'Search the history', exact: true })
  const author = card.getByRole('combobox', { name: 'Author', exact: true })
  const category = card.getByRole('combobox', { name: 'Record category' })
  const events = card.locator('[data-kind="event"]')
  await search.fill('agent-4')
  await expect(events).toHaveCount(11)
  // Sixty authors are searched in the choice's own field, the records staying as they were found.
  await choose(author, '47', 'agent-47')
  await expect(events).toHaveCount(1)
  await expect(card.locator('[data-history-run]')).toContainText('agent-47')
  // Three categories are read at a glance, so they are only picked.
  await choose(category, '', 'Attached evidence')
  await expect(card.getByText('No matching records')).toBeVisible()
  await choose(category, '', 'System events')
  await expect(events).toHaveCount(1)
  await choose(author, '48', 'agent-48')
  await expect(card.locator('[data-history-run]')).toContainText('agent-48')
  await choose(category, '', 'All records')
  await expect(events).toHaveCount(1)
  await choose(author, 'all', 'All authors')
  await expect(search).toHaveValue('agent-4')
  await expect(events).toHaveCount(11)
})

test('in a narrow card the History filters stand inside it, none over another', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 700 })
  await page.addInitScript(() => localStorage.setItem('valkama-locale', 'ru'))
  const card = await openCard(page)
  await card.getByRole('tab', { name: 'История', exact: true }).click()
  const controls = [
    card.getByRole('searchbox', { name: 'Поиск в истории', exact: true }),
    card.getByRole('combobox', { name: 'Категория записи' }),
    card.getByRole('combobox', { name: 'Автор', exact: true }),
  ]
  const boxes: DOMRect[] = []
  for (const control of controls) {
    await expect(control).toBeVisible()
    boxes.push(await control.evaluate((node) => node.getBoundingClientRect().toJSON() as DOMRect))
  }
  expect(boxes).toHaveLength(3)
  for (const box of boxes) {
    expect(box.left).toBeGreaterThanOrEqual(0)
    expect(box.right).toBeLessThanOrEqual(390)
  }
  const over = boxes.flatMap((one, place) =>
    boxes
      .slice(place + 1)
      .filter(
        (other) =>
          one.left < other.right &&
          other.left < one.right &&
          one.top < other.bottom &&
          other.top < one.bottom,
      ),
  )
  expect(over).toEqual([])
})

test('names and times of a day stand in one column each, and a repeat is not drawn', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  const card = await openCard(page)
  await card.getByRole('tab', { name: 'History', exact: true }).click()
  const lines = card.locator('[data-kind="event"]')
  await expect(lines).toHaveCount(60)
  const drawn = await lines.evaluateAll((rows) =>
    rows.map((row) => {
      const [name, , at] = [...row.children].map((part) => part.getBoundingClientRect())
      return { name: name.left, at: at.right }
    }),
  )
  expect(drawn).toHaveLength(60)
  for (const edge of ['name', 'at'] as const) {
    const places = drawn.map((line) => line[edge])
    expect(Math.max(...places) - Math.min(...places), edge).toBeLessThanOrEqual(1)
  }
})
