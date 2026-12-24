/**
 * What Agent decisions opens on, in the real app against a double of the server's summary. The
 * oracle is the page's contract in DESIGN.md: the decisions to check stand first, each group
 * says how many it holds, the work the owner gave is one press away, the address keeps the choice
 * through a reload, and a goal closed says why.
 */
import { expect } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { decisionsBack, decisionsDouble } from '../support/decisionsDouble.ts'
import { installBackend } from './backend.ts'
import { spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'

const WORDS = {
  en: {
    all: 'All',
    assigned: 'Assigned',
    close: 'Goal closed',
    group: 'Which decisions',
    review: 'To check',
  },
  ru: {
    all: 'Все',
    assigned: 'Поручено',
    close: 'Закрытие цели',
    group: 'Какие решения',
    review: 'К проверке',
  },
} as const

const pageAt = (state: Record<string, string>) =>
  serializePlatformRoute({ module_id: 'decisions', scope: spaceScope, state })

for (const [lang, width] of [
  ['en', 1440],
  ['ru', 1440],
] as const) {
  test.describe(`Agent decisions' groups, ${lang} at ${width}px`, () => {
    test.use({ locale: lang === 'ru' ? 'ru-RU' : 'en-US' })

    test('opens on what is to be checked and keeps the choice in the address', async ({
      page,
    }, info) => {
      const words = WORDS[lang]
      // Thirty decisions with the ten points in turn: six are work the owner gave.
      const double = decisionsDouble(decisionsBack(30, new Date(Date.now() - 60_000)))
      await installBackend(page, { decisions: (query) => double.read(query) })
      await page.setViewportSize({ width, height: 844 })
      await page.goto(pageAt({ period: 'weeks4' }))

      const rows = page.locator('.decisions-table [data-event]')
      const group = (name: string, count: number) =>
        page.getByRole('radio', { name: `${name} ${count}`, exact: true })
      await expect(rows).toHaveCount(24)
      await expect(group(words.review, 24)).toBeChecked()
      await expect(group(words.all, 30)).toBeInViewport({ ratio: 1 })
      // Its kind stands over the reason, as a line of its own.
      const kind = page.locator('[data-part="point"]')
      const closed = rows.filter({ has: kind.getByText(words.close) }).first()
      await expect(closed.getByRole('cell').filter({ has: kind })).toHaveText(
        new RegExp(`^${words.close}\\s+Reason \\d+$`, 'u'),
      )
      await page.screenshot({ path: info.outputPath(`groups-${lang}-${width}.png`) })

      await group(words.assigned, 6).click()
      await expect(rows).toHaveCount(6)
      const chosen = pageAt({ period: 'weeks4', group: 'commissioned' })
      await expect.poll(() => page.url()).toContain(chosen)
      await page.reload()
      await expect(rows).toHaveCount(6)
      await expect(group(words.assigned, 6)).toBeChecked()

      await group(words.review, 24).click()
      await expect(rows).toHaveCount(24)
      await expect.poll(() => new URL(page.url()).search).not.toContain('group')
    })
  })
}

// A bar short of room says the three as one list, on the bar's one line or a phone's second row.
for (const [lang, width] of [
  ['en', 1280],
  ['en', 390],
  ['ru', 390],
] as const) {
  test.describe(`Agent decisions' groups as a list, ${lang} at ${width}px`, () => {
    test.use({ locale: lang === 'ru' ? 'ru-RU' : 'en-US' })

    test('keep the bar as short as one with no groups, and choose as the segments do', async ({
      page,
    }) => {
      const words = WORDS[lang]
      const double = decisionsDouble(decisionsBack(30, new Date(Date.now() - 60_000)))
      await installBackend(page, { decisions: (query) => double.read(query) })
      await page.setViewportSize({ width, height: 844 })
      await page.goto(pageAt({ period: 'weeks4' }))
      const rows = page.locator('.decisions-table [data-event]')
      await expect(rows).toHaveCount(24)

      const list = page.getByRole('combobox', { name: words.group })
      await expect(list).toHaveText(`${words.review} 24`)
      await expect(list).toBeInViewport({ ratio: 1 })
      const bar = page.locator('.decisions-bar')
      const tall = await bar.evaluate((node) => node.getBoundingClientRect().height)
      // One row of controls, or a phone's two and the gap between them, with 16px over and under.
      expect(tall).toBe(width <= 480 ? 112 : 68)
      // What the group counts is said once: no count stands between the bar and the table.
      await expect(page.locator('.decisions-table-count')).toHaveClass(/visually-hidden/u)

      await list.click()
      await page.getByRole('option', { name: `${words.assigned} 6`, exact: true }).click()
      await expect(rows).toHaveCount(6)
      await expect(list).toBeFocused()
      await expect
        .poll(() => page.url())
        .toContain(pageAt({ period: 'weeks4', group: 'commissioned' }))
    })
  })
}
