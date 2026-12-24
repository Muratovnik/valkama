/**
 * The scoped settings row, as Settings lays it out: nothing runs out of its row at the widths
 * the app supports, the choices start where the column starts, and the keyboard gives a row a
 * value of its own and gives it back without leaving the row.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { test } from './test.ts'

const SURFACE = '/tests/browser/harness.html?lang=ru&surface=settings-rows'

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 2400 })
  await page.goto(SURFACE)
  await expect(page.locator('.settings-rows-sheet')).toBeVisible()
}

for (const width of [1280, 1024, 769, 768, 760, 390]) {
  test(`no part of a row runs out of it at ${width}px`, async ({ page }) => {
    await open(page, width)

    const measured = await page.evaluate(() => {
      const frame = document.querySelector('.module-frame')
      const rows = [...document.querySelectorAll('.settings-row')].map((row) => {
        const outer = row.getBoundingClientRect()
        const control = row.querySelector('.settings-row-control')?.getBoundingClientRect()
        const escaping = [...row.querySelectorAll('*')]
          .filter((part) => {
            const box = part.getBoundingClientRect()
            return box.width > 0 && (box.right > outer.right + 0.5 || box.left < outer.left - 0.5)
          })
          .map((part) => part.className || part.tagName)
        return { name: row.querySelector('.settings-row-label')?.textContent, control, escaping }
      })
      return { scroll: frame && frame.scrollWidth - frame.clientWidth, rows }
    })

    expect(measured.scroll).toBe(0)
    for (const row of measured.rows) expect(row.escaping, row.name ?? '').toEqual([])
    // One column edge for every choice, scope rows and scoped rows alike.
    expect(new Set(measured.rows.map((row) => Math.round(row.control?.left ?? -1))).size).toBe(1)
  })
}

test('a choice is as wide as its segments, not as the column', async ({ page }) => {
  await open(page, 1280)
  for (const name of ['shared', 'own']) {
    const row = page.locator(`[data-row="${name}"]`)
    const column = await row.locator('.settings-row-control').boundingBox()
    const group = row.getByRole('radiogroup')
    const choice = await group.boundingBox()
    const last = await group.getByRole('radio').last().boundingBox()
    expect(choice?.x).toBe(column?.x)
    // Stretched, its track ran to the column's far edge with the segments at its start.
    const past = (choice?.x ?? 0) + (choice?.width ?? 0) - (last?.x ?? 0) - (last?.width ?? 0)
    expect(past, 'the track past its last segment').toBeLessThan(8)
    expect(choice?.width ?? Number.POSITIVE_INFINITY).toBeLessThan((column?.width ?? 0) - 20)
  }
})

test('the keyboard gives a row a value of its own and gives it back, named by the row', async ({
  page,
}) => {
  await open(page, 1280)
  const row = page.locator('[data-row="inheriting"]')
  const human = row.getByRole('radio', { name: 'Человек' })
  const mark = row.locator('[data-part="own-mark"]')
  await expect(human).toBeChecked()
  await expect(mark).toHaveCount(0)

  await human.focus()
  await page.keyboard.press('ArrowLeft')
  const agent = row.getByRole('radio', { name: 'Агент' })
  await expect(agent).toBeChecked()
  await expect(agent).toBeFocused()
  await expect(mark).toHaveText('своё')
  const choice = row.getByRole('radiogroup')
  await expect(choice).toHaveAccessibleName(/^Цель, которую агент предложил сам/)
  await expect(choice).toHaveAccessibleDescription('Решает агент и пишет, почему.')

  await page.keyboard.press('Tab')
  const back = row.getByRole('button', { name: /^Вернуть общее: Человек/u })
  await expect(back).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(mark).toHaveCount(0)
  await expect(back).toHaveCount(0)
  await expect(human).toBeChecked()
  await expect(human).toBeFocused()
})
