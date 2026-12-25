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

/** A card whose watches fired while nobody held it, put back in the queue, in its longest words. */
const CAME = {
  watch_id: '00000000-0000-4000-8000-000000000088',
  on: 'signal',
  condition: 'on the signal release-candidate-artifacts-uploaded',
  condition_message: { key: 'signal', values: { signal: 'release-candidate-artifacts-uploaded' } },
  action: 'wake',
  wakes: 'setter',
  by: { session_id: '0f1e2d3c-4b5a-4968-8778-000000000001', agent_id: null },
  since: '2026-08-13T08:00:00Z',
  expires_at: '2026-08-20T12:00:00Z',
  state: 'fired',
  ended_at: '2026-08-14T09:00:00Z',
  outcome: 'the signal release-candidate-artifacts-uploaded came',
  outcome_message: {
    key: 'signal',
    values: { signal: 'release-candidate-artifacts-uploaded', did: null },
  },
  note: `out/${'release-candidate-'.repeat(6)}`,
}

/** One whose condition will not come: what it waited for closed in another state. */
const ENDED = {
  ...CAME,
  watch_id: '00000000-0000-4000-8000-000000000089',
  on: 'state',
  condition: 'when MAIN-7 comes to completed',
  condition_message: { key: 'state', values: { reference: 'MAIN-7', state: 'completed' } },
  state: 'expired',
  outcome: 'MAIN-7 closed in cancelled; completed will not come',
  outcome_message: {
    key: 'closed',
    values: { reference: 'MAIN-7', closed: 'cancelled', state: 'completed' },
  },
  note: undefined,
}

for (const width of [1680, 1024, 390])
  test(`at ${width}px what a watch brought stands over why the card was blocked before it`, async ({
    page,
  }, info) => {
    await page.addInitScript(() => localStorage.setItem('valkama-locale', 'ru'))
    await page.setViewportSize({ width, height: 900 })
    await installBackend(page, {
      card: (read) => ({
        ...read,
        watch_outcomes: [CAME, ENDED],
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
    await expect(outcome.locator('[data-hindrance-note]')).toHaveText(CAME.note)
    await expect(ended).toHaveText(
      /Ожидание окончено: MAIN-7 закрыта в состоянии «Отменено»; «Выполнено» уже не наступит/u,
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
