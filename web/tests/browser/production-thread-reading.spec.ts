import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import { shot } from './boardPage.ts'
import { expectExpandedMeasurement, measurement } from './conversationReading.ts'
import { drawnBox } from './edges.ts'
import { openCard } from './editorPage.ts'
import { test } from './test.ts'
import { reply, root } from './threadFixtures.ts'

const size = (part: Locator) =>
  part.evaluate((el) => Number.parseFloat(getComputedStyle(el).fontSize))

const reports = [
  [
    'Очередь задержала запуск',
    'Первые пакеты дождались свободного слота. После освобождения очереди все три проверки закончились без ошибок.',
  ],
  [
    'Повторная проверка прошла быстрее',
    'Второй замер выполнялся на той же версии. На этот раз очередь была свободна, поэтому сравниваю только время самих тестов.',
  ],
  [
    'Результат подтвердился',
    'Контрольный запуск дал ту же картину. Время ожидания оставил в отдельной колонке, чтобы было видно, сколько заняла работа.',
  ],
] as const

for (const width of [390, 1280]) {
  test(`repeated reports keep separate reading groups and consistent source labels at ${width}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 900 })
    const { backend, drawer } = await openCard(page)
    const source = 'https://example.test/measurements'
    const command = 'check --all'
    for (const [index, [summary, note]] of reports.entries()) {
      backend.item.comments.push(
        root(45 + index, `**${summary}**\n\n${note}\n\n\`${command}\` · [Журнал](${source})`),
      )
    }
    await page.reload()
    const series = await Promise.all(
      reports.map(async ([summary, note]) => {
        const thread = drawer
          .getByRole('article', { name: /worker-a/u })
          .filter({ hasText: summary })
        await expect(thread).toHaveCount(1)
        const link = thread.getByRole('link', { name: 'Журнал', exact: true })
        await expect(link).toHaveAttribute('href', source)
        const code = thread.getByRole('code').filter({ hasText: command })
        await expect(code).toHaveText(command)
        const author = thread.getByText('worker-a', { exact: false }).first()
        const conclusion = thread.getByText(summary, { exact: true })
        expect(await size(author)).toBeLessThan(await size(conclusion))
        const prose = thread.getByText(note, { exact: true })
        const leading = await prose.evaluate((el) =>
          Number.parseFloat(getComputedStyle(el).lineHeight),
        )
        expect(leading).toBeGreaterThanOrEqual(1.4 * (await size(prose)))
        const box = await thread.evaluate((el) => {
          const { left, top, bottom } = el.getBoundingClientRect()
          return { left, top, bottom }
        })
        const heading = await drawnBox(conclusion)
        const inset = heading.left - box.left
        expect(inset).toBeGreaterThanOrEqual(11)
        expect(await thread.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(
          1,
        )
        return { box, style: [await size(code), await size(link), leading], inset }
      }),
    )
    series.sort((a, b) => a.box.top - b.box.top)
    const [first, second, third] = series
    for (const entry of [second, third]) {
      expect(entry.style).toEqual(first.style)
      expect(entry.inset).toBeCloseTo(first.inset, 0)
    }
    const gap = second.box.top - first.box.bottom
    expect(gap).toBeGreaterThanOrEqual(12)
    expect(third.box.top - second.box.bottom).toBeCloseTo(gap, 0)
    await drawer
      .getByText(reports[1][0], { exact: true })
      .evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await page.screenshot(shot(info, `reports-${width}.png`))
  })
}

for (const setup of [
  { locale: 'en-US', expand: 'Show all', collapse: 'Show less' },
  { locale: 'ru-RU', expand: 'Показать полностью', collapse: 'Свернуть' },
]) {
  test.describe(setup.locale, () => {
    test.use({ locale: setup.locale })
    for (const width of [390, 1280]) {
      test(`an expanded measurement keeps commands and columns readable at ${width}`, async ({
        page,
      }, info) => {
        await page.setViewportSize({ width, height: 900 })
        const { backend, drawer } = await openCard(page)
        backend.item.comments.push(root(40, measurement), reply(41, 40, 'Confirmed the baseline.'))
        await page.reload()
        const thread = drawer
          .getByRole('article', { name: /worker-a/u })
          .filter({ hasText: 'Measurements with the controls' })
        await expect(thread).toHaveCount(1)
        const more = thread.getByRole('button', { name: setup.expand, exact: true })
        await expect(more).toHaveAttribute('aria-expanded', 'false')
        await more.click()
        const frame = await expectExpandedMeasurement(
          thread,
          drawer,
          info,
          `reading-${setup.locale}-${width}.png`,
        )
        const author = thread.getByText('worker-a', { exact: false }).first()
        const conclusion = thread
          .getByText('Measurements with the controls', { exact: false })
          .first()

        expect(await size(author)).toBeLessThan(await size(conclusion))
        const response = thread.getByText('Confirmed the baseline.')
        const answer = await drawnBox(response)
        const table = await drawnBox(frame)
        expect(answer.top).toBeGreaterThan(table.bottom)
        await thread.getByRole('button', { name: setup.collapse, exact: true }).click()
        await expect(more).toHaveAttribute('aria-expanded', 'false')
      })
    }
  })
}
