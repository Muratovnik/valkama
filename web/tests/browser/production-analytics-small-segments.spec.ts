/**
 * The small parts of a day keep a proportional place on the common scale. A press lands on
 * the series drawn there; a zero is no segment or table action. A share smaller than a screen
 * pixel still has the same series action in the period table and through the chart's keyboard.
 */
import assert from 'node:assert/strict'

import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { parsePlatformRoute } from '@/shared/api/platformRoute.ts'

import { value } from '../fixtures/analytics.ts'
import type { TimedStretch } from '../fixtures/analytics.ts'
import { NIGHT_GROUP, WORK_GROUP } from '../fixtures/quotaSpent.ts'
import { openReport, pageAt, record, serve } from './analyticsPage.ts'
import { test } from './test.ts'

const days = [
  { day: 9, figures: { cedar: 36_000, iris: 0, larch: 0 } },
  { day: 10, figures: { cedar: 600, iris: 240, larch: 480 } },
  { day: 11, figures: { cedar: 240, iris: 60, larch: 960 } },
] as const

const usage: TimedStretch[] = days.flatMap(({ day, figures }) =>
  Object.entries(figures)
    .filter(([, seconds]) => seconds > 0)
    .map(([series, seconds]) => ({
      at: new Date(2026, 10, day, 10),
      group: { ...(day === 9 ? WORK_GROUP : NIGHT_GROUP), model: value(series) },
      spend: { seconds },
    })),
)

const dayKey = (day: number) => `2026-11-${String(day).padStart(2, '0')}T00:00:00+00:00`
const CHART = '[data-chart="periods"]'
const segment = (day: Locator, key: string) => day.locator(`[data-series="v:${key}"]`)

async function measure(day: Locator) {
  return day.evaluate((element) => {
    const stack = element.querySelector('[data-hint-mark]')
    if (!stack) throw new Error('Expected the period stack')
    const { top, bottom } = stack.getBoundingClientRect()
    return {
      top,
      bottom,
      segments: [...stack.querySelectorAll<HTMLElement>('[data-series]')].map((part) => {
        const { x, y, width, height } = part.getBoundingClientRect()
        const point = {
          x: Math.floor(x + width / 2),
          y: height >= 1 ? Math.ceil(y) : y + height / 2,
        }
        const target = document.elementFromPoint(point.x, point.y)
        return {
          key: part.dataset.series,
          x: point.x,
          y: point.y,
          top: y,
          bottom: y + height,
          height,
          hit: target?.closest('[data-series]') === part,
        }
      }),
    }
  })
}

async function measureAtCutoff(chart: Locator, first: Locator, upper: Locator) {
  const fieldHeight = '--period-field-height'
  const previous = await chart.evaluate((figure, property) => {
    const height = figure.style.getPropertyValue(property)
    figure.style.setProperty(property, '300px')
    return height
  }, fieldHeight)
  // The axis ends at ten hours, so four minutes in a 300px field take exactly 2px.
  try {
    const [foot, above] = await Promise.all([measure(first), measure(upper)])
    return {
      first: foot.segments.find(({ key }) => key === 'v:cedar')?.height,
      upper: above.segments.find(({ key }) => key === 'v:iris')?.height,
    }
  } finally {
    await chart.evaluate(
      (figure, [property, value]) => {
        figure.style.setProperty(property, value)
      },
      [fieldHeight, previous] as const,
    )
  }
}

async function opens(page: Page, key: string) {
  await expect
    .poll(() => parsePlatformRoute(page.url()).state?.detail)
    .toBe(JSON.stringify({ by: 'model', value: key }))
  await page.keyboard.press('Escape')
  await expect.poll(() => parsePlatformRoute(page.url()).state?.detail).toBeUndefined()
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

async function clickSegment(page: Page, day: Locator, key: string) {
  await segment(day, key).scrollIntoViewIfNeeded()
  await expect
    .poll(async () => {
      const { segments } = await measure(day)
      return segments.find((part) => part.key === `v:${key}`)?.hit
    })
    .toBe(true)
  const { segments } = await measure(day)
  const target = segments.find((part) => part.key === `v:${key}`)
  assert.ok(target, `the day has a ${key} segment`)
  await page.mouse.click(target.x, target.y)
  await opens(page, key)
}

async function highlightedSeries(page: Page, key: string, action: string) {
  const highlighted = page.locator('.tooltip-hint .tooltip-body-current')
  await expect(highlighted, `${action}: one highlighted tooltip row`).toHaveCount(1)
  await expect(highlighted, `${action}: the highlighted row is visible`).toBeVisible()
  await expect(highlighted, `${action}: the highlighted series`).toHaveAttribute(
    'data-row',
    `v:${key}`,
  )
  return highlighted.evaluate((row: HTMLElement) => row.dataset.row)
}

const viewports = [
  [1440, 'ru-RU', 'dark'],
  [1920, 'en-US', 'light'],
  [1280, 'en-US', 'dark'],
  [1150, 'ru-RU', 'light'],
  [1024, 'ru-RU', 'dark'],
  [390, 'en-US', 'light'],
] as const

for (const [width, locale, colorScheme] of viewports) {
  test.describe(`segments at ${width} ${locale} ${colorScheme}`, () => {
    test.use({ locale, colorScheme, timezoneId: 'UTC' })

    test('a narrow segment, its neighbor, the period and its table keep their own actions', async ({
      page,
    }, info) => {
      const ru = locale === 'ru-RU'
      await serve(page, usage)
      const analytics = await openReport(page, width, pageAt({ by: 'model', open: 'section' }))
      const daysSection = analytics.locator('[data-shown]').filter({
        has: page.getByRole('radiogroup', { name: /agent time per day|время агентов по дням/iu }),
      })
      const daysChart = daysSection.locator(CHART)
      await expect(daysChart).toHaveCount(1)
      const day = (number: number) =>
        daysChart.locator(`[data-tooltip-area][data-key="${dayKey(number)}"]`)
      const first = day(9)
      const second = day(10)
      const third = day(11)
      await expect(first.locator('[data-series]')).toHaveCount(1)
      await expect(segment(first, 'iris')).toHaveCount(0)
      await expect(second.locator('[data-series]')).toHaveCount(3)
      await expect(third.locator('[data-series]')).toHaveCount(3)
      await info.attach('period-segments.png', {
        body: await daysChart.screenshot(),
        contentType: 'image/png',
      })
      await second.scrollIntoViewIfNeeded()

      // The reference day has one undivided segment. Use it as the independent scale control.
      const reference = await measure(first)
      const scale = (reference.bottom - reference.top) / 36_000
      const measured = await measure(second)
      const small = await measure(third)
      const cutoff = await measureAtCutoff(daysChart, third, second)
      await record(info, 'period-segments', { scale, reference, measured, small, cutoff })
      expect(scale).toBeGreaterThan(0)
      expect(measured.bottom - measured.top).toBeCloseTo(scale * 1320, 1)
      expect(small.bottom - small.top).toBeCloseTo(scale * 1260, 1)
      const iris = measured.segments.find(({ key }) => key === 'v:iris')
      const cedar = measured.segments.find(({ key }) => key === 'v:cedar')
      const larch = measured.segments.find(({ key }) => key === 'v:larch')
      assert.ok(cedar && iris && larch, 'each known series keeps a segment')
      expect(iris.height).toBeCloseTo(scale * 240, 1)
      expect(cutoff.first).toBeCloseTo(2, 1)
      expect(cutoff.upper).toBeCloseTo(2, 1)
      expect(iris.hit).toBe(true)
      expect(cedar.hit).toBe(true)
      expect(larch.hit).toBe(true)
      expect(iris.bottom).toBeLessThanOrEqual(larch.top + 0.02)
      expect(larch.bottom).toBeLessThanOrEqual(cedar.top + 0.02)

      await page.mouse.move(larch.x, larch.y)
      const neighbor = await highlightedSeries(page, 'larch', 'pointer on the neighbor')
      await page.mouse.move(iris.x, iris.y)
      const hovered = await highlightedSeries(page, 'iris', 'pointer on the narrow segment')
      await page.mouse.click(iris.x, iris.y)
      await opens(page, 'iris')
      await clickSegment(page, second, 'cedar')
      await clickSegment(page, second, 'larch')

      const thirdIris = segment(third, 'iris')
      await third.locator('button[data-cell]:not([data-series])').focus()
      await page.keyboard.press('ArrowUp')
      await page.keyboard.press('ArrowUp')
      await page.keyboard.press('ArrowUp')
      await expect(thirdIris).toBeFocused()
      const keyed = await highlightedSeries(page, 'iris', 'ArrowUp to the subpixel segment')
      await record(info, 'period-segment-highlight', { neighbor, hovered, keyed })
      await page.keyboard.press('Enter')
      await opens(page, 'iris')

      const changes = daysChart.locator('[data-hint-list="legend"] [data-mark="change"]')
      await expect(changes).toHaveAttribute('aria-pressed', 'true')
      await changes.click()
      await expect(changes).toHaveAttribute('aria-pressed', 'false')
      await expect(thirdIris).toHaveCount(1)

      const tableSwitch = daysSection.getByRole('radio', {
        name: ru ? 'Таблица' : 'Table',
        exact: true,
      })
      await tableSwitch.click()
      const table = analytics
        .getByRole('table')
        .filter({ has: page.locator(`tr[data-key="${dayKey(11)}"]`) })
      const zeroRow = table.locator(`tr[data-key="${dayKey(9)}"]`)
      const row = table.locator(`tr[data-key="${dayKey(11)}"]`)
      await expect(zeroRow.getByRole('button')).toHaveCount(2)
      const exactMinute = /^1\s*(?:min|мин)$/u
      const tiny = row.getByRole('button', { name: exactMinute })
      await expect(row.getByRole('cell', { name: /^21\s*(?:min|мин)$/u })).toHaveCount(1)
      await tiny.click()
      await opens(page, 'iris')

      await daysSection.getByRole('radio', { name: ru ? 'График' : 'Chart', exact: true }).click()
      const period = second.locator('button[data-cell]:not([data-series])')
      await period.click({ position: { x: 4, y: 8 } })
      await expect.poll(() => parsePlatformRoute(page.url()).state?.period).toBe('custom')
    })
  })
}
