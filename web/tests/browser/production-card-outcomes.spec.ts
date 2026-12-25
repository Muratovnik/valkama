/**
 * What a watch brought while nobody took the card, in the built application: under the card's state,
 * at a wide, a laptop's and a phone's width, the outcome with a process's note as written, and
 * under it why the card was blocked before the outcome put it back in the queue.
 */
import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { spaceScope, workItemRef } from './planningFixtures.ts'
import { test } from './test.ts'

const CARD = serializePlatformRoute({
  module_id: 'planning',
  scope: spaceScope,
  entity: planningWorkItemEntity(workItemRef),
})

async function box(target: Locator) {
  const bounds = await target.boundingBox()
  if (!bounds) throw new Error('not laid out')
  return { ...bounds, right: bounds.x + bounds.width }
}

/** What came to a card while nobody held it, in its longest words. */
const CAME = {
  event_id: 81,
  source: 'watch',
  condition: 'on the signal release-candidate-artifacts-uploaded',
  state: 'fired',
  at: '2026-08-14T09:00:00Z',
  outcome: 'the signal release-candidate-artifacts-uploaded came',
  outcome_message: {
    key: 'signal',
    values: { signal: 'release-candidate-artifacts-uploaded', did: null },
  },
  note: `out/${'release-candidate-'.repeat(6)}`,
}
/** One whose condition will not come: what it waited for closed in another state. */
const ENDED = {
  event_id: 82,
  source: 'watch',
  condition: 'when MAIN-7 comes to completed',
  state: 'expired',
  at: '2026-08-14T10:00:00Z',
  outcome: 'MAIN-7 closed in cancelled; completed will not come',
  outcome_message: {
    key: 'closed',
    values: { reference: 'MAIN-7', closed: 'cancelled', state: 'completed' },
  },
}
/** What the card came back with from being put off. */
const RETURNED = {
  event_id: 83,
  source: 'put_off',
  condition: 'until 2026-08-15: the vendor answers by then',
  state: 'fired',
  at: '2026-08-15T00:01:00Z',
  outcome: 'date 2026-08-15',
  outcome_message: { key: 'put_off_date', values: { until: '2026-08-15' } },
}

for (const width of [1680, 1024, 390])
  test(`at ${width}px what a watch brought stands over why the card was blocked before it`, async ({
    page,
  }, info) => {
    // A day of the running year is written without the year.
    await page.clock.setFixedTime(new Date('2026-08-16T09:00:00Z'))
    await page.addInitScript(() => localStorage.setItem('valkama-locale', 'ru'))
    await page.setViewportSize({ width, height: 900 })
    await installBackend(page, {
      card: (read) => ({
        ...read,
        wait_outcomes: [CAME, ENDED, RETURNED],
        blocked_before: 'Нет ключа `export` от поставщика: ждём ответа на письмо',
      }),
    })
    await page.goto(CARD)
    const drawer = page.locator('.drawer')
    const [outcome, ended] = [0, 1].map((nth) =>
      drawer.locator('[data-hindrance="outcome"]').nth(nth),
    ) as [Locator, Locator]
    const before = drawer.locator('[data-hindrance="before"]')
    await expect(outcome).toContainText(
      'Условие наступило: пришёл сигнал release-candidate-artifacts-uploaded',
    )
    await expect(outcome).not.toContainText(CAME.note)
    const about = outcome.getByRole('button', { name: 'Заметка программы' })
    await about.click()
    await expect(page.locator('[data-hindrance-note]')).toHaveText(CAME.note)
    await about.press('Escape')
    await expect(page.locator('[data-hindrance-note]')).toHaveCount(0)
    await expect(ended).toHaveText(
      /Ожидание окончено: MAIN-7 закрыта в состоянии «Отменено»; «Выполнено» уже не наступит/u,
    )
    await expect(drawer.locator('[data-hindrance="outcome"]').nth(2)).toHaveText(
      'Условие наступило: пришёл срок, 15 августа',
    )
    await expect(before).toContainText('До этого была заблокирована: Нет ключа export')
    const [frame, said, over, was] = [
      await box(drawer),
      await box(outcome),
      await box(ended),
      await box(before),
    ]
    expect(said.right).toBeLessThanOrEqual(frame.right)
    expect(was.x, 'both lines start on one edge').toBeCloseTo(said.x, 0)
    expect(was.y).toBeGreaterThanOrEqual(over.y + over.height)
    expect(over.y).toBeGreaterThanOrEqual(said.y + said.height)
    await expectNoSilentClipping(page, `outcomes at ${width}`, '.drawer')
    await page.screenshot({ path: info.outputPath(`outcomes-${width}.png`) })
  })
