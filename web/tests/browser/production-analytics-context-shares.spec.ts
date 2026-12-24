import { expect } from '@playwright/test'

import { messages } from '@/shared/i18n/index.ts'

import { contextAnswer } from '../fixtures/contextSection.ts'
import { openPanel, pageScroll, serve } from './analyticsPage.ts'
import { ADDRESS, openAll, panelOf, rowsOf, serveContext, speak } from './contextPanel.ts'
import { requestedShot } from './keptShots.ts'
import { test } from './test.ts'

const subject = `processor_${'abcdef'.repeat(16)}`

/** Five extra sources read 15 cached tokens in all, adding none. No price for those reads. */
function manyClasses() {
  const answer = contextAnswer()
  const { rows, total } = answer.usage
  const first = rows[0]
  if (!first) throw new Error('The fixture needs a source')
  const classes = ['advisor', 'hook', 'reminder', 'compaction', 'subagent']
  for (const [index, klass] of classes.entries()) {
    const read = index + 1
    rows.push({
      ...first,
      group: {
        context_source: { class: klass, subject, id: `${klass}/${subject}`, unknown: false },
      },
      tokens: { ...first.tokens, input: 0, cached_read: read, cache_write_5m: 0 },
      appended_tokens: 0,
      estimated_api_cost_usd: null,
      unpriced_tokens: read,
      calls: 1,
      running: false,
    })
  }
  total.tokens.cached_read = 5955
  total.unpriced_tokens = 15
  return answer
}

for (const width of [390, 1280, 1720]) {
  test(`ru at ${width}px: all eight folded classes use the period, each source keeps its class`, async ({
    page,
  }) => {
    await speak(page, 'ru')
    await serve(page)
    await serveContext(page, manyClasses())
    await page.setViewportSize({ width, height: 900 })
    await openPanel(page, ADDRESS)
    const panel = panelOf(page)
    const views = panel.locator('[data-shown]')
    await expect(rowsOf(page, 'class')).toHaveCount(11)
    await expect(panel.locator('dd[data-figure="tokens"] [data-part="metric-value"]')).toHaveText(
      '6,9 тыс.',
    )
    await expect(panel.locator('dd[data-figure="appended"] [data-part="metric-value"]')).toHaveText(
      '820',
    )
    await views.getByRole('radio', { name: messages.ru.analytics.shown.ring, exact: true }).click()
    await expect(views.locator('[data-member]')).toHaveCount(8)
    await expect(views.getByRole('listitem').filter({ hasText: 'Остальное' })).toContainText(
      '368 · 5 %',
    )
    await expect(views.locator('[data-member] dt')).toHaveText([
      'Не разнесено',
      'Инструкции',
      'Ответ модели',
      'Субагенты',
      'Сжатие',
      'Напоминания',
      'Хуки',
      'Советник',
    ])
    await expect(views.locator('[data-member] dd')).toHaveText([
      '161 · 2 %',
      '110 · 2 %',
      '82 · 1 %',
      '5 · <1 %',
      '4 · <1 %',
      '3 · <1 %',
      '2 · <1 %',
      '1 · <1 %',
    ])
    await page.evaluate(() => document.fonts.ready)
    await expect(views.getByText('Советник', { exact: true })).toBeVisible()
    await requestedShot(views, `ru-${width}-ring`)

    await openAll(page)
    const source = rowsOf(page, 'source').and(page.locator('[data-klass="advisor"]'))
    await source.scrollIntoViewIfNeeded()
    await expect(source.locator('[data-part="detail"]')).toContainText('Советник')
    await expect(source.locator('[data-part="tokens"]')).toHaveText('1 · <1 %')
    await expect(source.locator('[data-figure="cost"]')).toHaveText('—')
    const name = source.locator('[data-part="name"]')
    await expect(name).toHaveText(subject)
    await expect(name).toBeInViewport()
    expect(await name.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(
      1,
    )
    expect(await pageScroll(page)).toBe(0)
    await requestedShot(page, `ru-${width}-sources`)
  })
}
