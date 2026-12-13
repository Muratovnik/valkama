import assert from 'node:assert/strict'

import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { parsePlatformRoute } from '@/shared/api/platformRoute.ts'

import { seatValue, value } from '../fixtures/analytics.ts'
import type { TimedStretch } from '../fixtures/analytics.ts'
import { contextAnswer } from '../fixtures/contextSection.ts'
import { openPanel, openReport, pageAt, serve } from './analyticsPage.ts'
import { ADDRESS, rowsOf, serveContext, speak } from './contextPanel.ts'
import { hint } from './hintFramesPage.ts'
import { test } from './test.ts'

const at = new Date(2026, 10, 10, 10)
const organization = 'ca11ab1e-0000-4000-8000-000000000001'
const group = { account: value(organization), seat: seatValue(`${organization}/`) }
const pairs = Array.from({ length: 36 }, (_, index) => {
  const project = `Research observatory expedition to the southern hemisphere ${Math.floor(index / 6) + 1}`
  const model = `experimental-model-revision-${(index % 6) + 1}`
  return {
    project,
    model,
    minutes: 36 - index,
    label: `${project} · ${model}`,
  }
})
const dense: TimedStretch[] = pairs.map(({ project, model, minutes }) => ({
  at,
  group: {
    ...group,
    project: { ...value(project.replaceAll(' ', '-')), name: project },
    model: value(model),
  },
  spend: { seconds: minutes * 60 },
}))

/** A full row name belongs to its own amount, even when focus is on a neighbour. */
async function expectNamedAmount(table: Locator, name: string, amount: RegExp) {
  const page = table.page()
  await expect(hint(page)).toContainText(name)
  const row = table.getByRole('row').filter({ hasText: name })
  const value = row.getByRole('cell').first()
  await expect(value).toHaveText(amount)
  const text = await value.evaluate((cell) => {
    const range = document.createRange()
    range.selectNodeContents(cell)
    return range.getBoundingClientRect().toJSON()
  })
  const full = await hint(page).boundingBox()
  const box = await row.boundingBox()
  assert.ok(full && box)
  const end = full.y + full.height
  const inside = full.y >= box.y - 1 && end <= box.y + box.height + 1
  const beside = end < box.y || full.y > box.y + box.height
  expect(inside || beside, 'a label does not run from one record into the next').toBe(true)
  expect(Boolean(await hint(page).getAttribute('data-row-preview'))).toBe(beside)
  if (inside) {
    expect(full.x + full.width, 'the expanded name ends before its amount').toBeLessThanOrEqual(
      text.left,
    )
    expect(full.y).toBeLessThan(text.bottom)
    expect(end).toBeGreaterThan(text.top)
  }
}

async function expectOtherRowClear(name: Locator) {
  const full = await hint(name.page()).boundingBox()
  const row = await name.evaluate((button) => {
    const record = button.closest('tr')
    if (!record) throw new Error('Missing neighbouring record')
    const { top, bottom } = record.getBoundingClientRect()
    return { top, bottom }
  })
  assert.ok(full)
  expect(
    full.y + full.height <= row.top + 1 || full.y >= row.bottom - 1,
    'the complete name and the amount on the adjacent row are both readable',
  ).toBe(true)
}

async function detail(page: Page) {
  await expect
    .poll(() => parsePlatformRoute(page.url()).state?.detail)
    .toBe(JSON.stringify({ by: 'model', value: 'iris' }))
  await page.keyboard.press('Escape')
  await expect.poll(() => parsePlatformRoute(page.url()).state?.detail).toBeUndefined()
}

for (const [locale, width, heading, category] of [
  ['ru', 390, 'Проект · Модель', 'Инструкции'],
  ['en', 1440, 'Project · Model', 'Instructions'],
] as const) {
  const accountLead = locale === 'ru' ? 'Не определён · орг. ca11ab1e' : 'Unknown · Org ca11ab1e'

  test.describe(`dense reports in ${locale} at ${width}px`, () => {
    test.beforeEach(async ({ page }) => {
      await speak(page, locale)
      await page.setViewportSize({ width, height: 1000 })
    })

    test.afterEach(async ({ page }, info) => {
      await info.attach(`report-${locale}-${info.title.split(' ').slice(0, 2).join('-')}.png`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('the account tile explicitly identifies the organization of unassigned work', async ({
      page,
    }) => {
      await serve(page, dense)
      await page.goto(pageAt({ by: 'overview' }))
      const account = page.locator('[data-section="seat"] [data-rail-account="true"]')
      await expect(account).toHaveText(accountLead)
      await account.scrollIntoViewIfNeeded()
      await page.evaluate(() => document.fonts.ready)
      expect(
        await account.evaluate((element) => {
          const range = document.createRange()
          range.selectNodeContents(element)
          const box = element.getBoundingClientRect()
          const lines = [...range.getClientRects()]
          return (
            lines.length > 0 &&
            lines.every((line) => line.right <= box.right + 1 && line.bottom <= box.bottom + 1)
          )
        }),
      ).toBe(true)
    })

    test('each project and model has a distinct row and a figure even where bars share their hue', async ({
      page,
    }) => {
      await serve(page, dense)
      const report = await openReport(page, width, pageAt({ by: 'project', across: 'model' }))
      const table = report
        .getByRole('table')
        .filter({ has: page.getByRole('columnheader').filter({ hasText: heading }) })
      const names = table.getByRole('rowheader').getByRole('button')
      await expect(names).toHaveText(pairs.map((pair) => pair.label))
      await page.evaluate(() => document.fonts.ready)
      const boxes = await names.evaluateAll((buttons) =>
        buttons.map((button) => {
          const box = button.getBoundingClientRect()
          const range = document.createRange()
          const text = document.createTreeWalker(button, NodeFilter.SHOW_TEXT)
          const positions = []
          for (let node = text.nextNode(); node; node = text.nextNode()) {
            const value = node.textContent ?? ''
            for (const match of value.matchAll(/\d/gu)) {
              range.setStart(node, match.index)
              range.setEnd(node, match.index + 1)
              const rect = range.getBoundingClientRect()
              if (rect.width > 0 && rect.right <= box.right + 1) positions.push(rect.top)
            }
          }
          return new Set(positions).size
        }),
      )
      expect
        .soft(boxes, 'both distinguishing numbers visible on separate lines')
        .toEqual(Array.from({ length: 36 }, () => 2))
      const bars = report
        .locator('[data-kind="category"] [data-key]')
        .filter({ hasText: 'Research observatory' })
      await expect(bars).toHaveCount(12)
      const tail = bars.nth(11)
      const neighbor = bars.nth(10)
      await expect(tail.locator('[data-slot]')).toHaveAttribute('data-slot', 'other')
      await expect(neighbor.locator('[data-slot]')).toHaveAttribute('data-slot', 'other')
      await neighbor.press('ArrowDown')
      await expect(tail).toBeFocused()
      await expect(tail).toHaveAccessibleDescription(
        /hemisphere 2 · experimental-model-revision-6 25\s*(?:min|мин)/u,
      )
      const last = pairs.at(-1)
      assert.ok(last)
      // Leave the pointer over the rows the keyboard will scroll into view.
      await page.mouse.move(186, 688)
      await names.nth(34).focus()
      await page.keyboard.press('Tab')
      await expect(names.last()).toBeFocused()
      await expectNamedAmount(table, last.label, /^1\s*(?:min|мин)$/u)
      const previous = pairs.at(-2)
      assert.ok(previous)
      await page.keyboard.press('Shift+Tab')
      await expect(names.nth(34)).toBeFocused()
      await names.last().hover()
      await expectNamedAmount(table, last.label, /^1\s*(?:min|мин)$/u)
      await expectOtherRowClear(names.nth(34))
      await page.keyboard.press('Tab')
      await expect(names.last()).toBeFocused()
      await names.nth(34).hover()
      await expectNamedAmount(table, previous.label, /^2\s*(?:min|мин)$/u)
      await expectOtherRowClear(names.last())
      await expect(names.last()).toBeFocused()
      await expect(table.getByRole('row').filter({ hasText: last.label })).toContainText(
        /1\s*(?:min|мин)/u,
      )
    })

    test('a thin sector and its legend both open the model they name', async ({ page }) => {
      await serve(
        page,
        Object.entries({ cedar: 14_340, iris: 60 }).map(([model, seconds]) => ({
          at,
          group: { ...group, model: value(model) },
          spend: { seconds },
        })),
      )
      const report = await openReport(page, width, pageAt({ by: 'model' }))
      const ring = report.getByRole('figure').filter({ has: page.locator('[data-sector]') })
      const entry = ring.locator('[data-series="v:iris"]')
      await expect(
        ring.getByRole('listitem').filter({ has: page.locator('[data-series="v:iris"]') }),
      ).toContainText(/1\s*(?:min|мин) · <1\s*%/u)
      await ring.locator('[data-key="v:cedar"]').press('ArrowDown')
      const sector = ring.locator('[data-key="v:iris"]')
      await expect(sector).toBeFocused()
      await expect(hint(page)).toContainText('iris')
      await page.keyboard.press('Enter')
      await detail(page)
      await entry.hover()
      await expect(sector).toHaveAttribute('data-lifted', '')
      await entry.click()
      await detail(page)
    })

    test('a tiny context class says its tokens beside its own name and agrees with the table', async ({
      page,
    }) => {
      await serve(page)
      const answer = contextAnswer()
      const base = answer.usage.rows.find((row) => row.group.context_source.class === 'base')
      assert.ok(base)
      base.tokens.cached_read = 102_000
      answer.usage.total.tokens.cached_read = 105_940
      await serveContext(page, answer)
      await openPanel(page, ADDRESS)
      const bar = page.getByRole('figure').locator('[data-key="instructions"]')
      await expect(bar).toContainText(category)
      await expect(bar).toContainText(/110\s*·\s*<1\s*%/u)
      await bar.press('ArrowUp')
      await page.keyboard.press('ArrowDown')
      await expect(bar).toBeFocused()
      const row = rowsOf(page, 'class').and(page.locator('[data-klass="instructions"]'))
      await expect(row.locator('[data-part="name"]')).toHaveText(category)
      await expect(row.locator('[data-figure="read"]')).toHaveText('100')
      await expect(row.locator('[data-figure="anew"]')).toHaveText('10')
    })
  })
}
