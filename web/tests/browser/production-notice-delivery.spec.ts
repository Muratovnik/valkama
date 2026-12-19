import { expect } from '@playwright/test'

import type { NoticeReceipt } from '@/shared/api/planningModel.ts'

import { asked, openQuestion } from './questionPage.ts'
import { test } from './test.ts'
import { reply, root } from './threadFixtures.ts'

const receipt: NoticeReceipt = {
  state: 'queue_failed',
  session: 'session-one',
  agent: null,
  client: 'codex',
  reference: 'MAIN-42',
  at: '2026-10-24T12:01:00Z',
}

test.use({ hasTouch: true })

test('checking a saved answer and its thread never resubmits the decision', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const entry = asked({
    status: 'answered',
    answers: { route: 'move' },
    answered_by: 'user',
    by_person: true,
    resolved_at: '2026-10-24T12:00:00Z',
  })
  const { card, drawer, backend, requests } = await openQuestion(page, [entry])
  const toggle = card.getByRole('button', { name: 'Notification delivery' })
  await expect(card).toBeVisible()
  await expect(toggle).toHaveCount(0)

  entry.request.delivery = [receipt, { ...receipt, state: 'queued', session: 'session-two' }]
  backend.item.comments.push(
    root(1, 'First note', { delivery: [{ ...receipt, state: 'hook_excerpt' }] }),
    reply(2, 1, 'Reply to first note', {
      delivery: [{ ...receipt, state: 'queue_uncertain', session: 'session-three' }],
    }),
  )
  await page.reload()
  await expect(card.getByRole('status').filter({ hasText: 'session-one' })).toContainText(
    'Share the work item link',
  )
  await expect(drawer.getByRole('status').filter({ hasText: 'session-three' })).toContainText(
    'First refresh the card',
  )
  const queued = card.getByText(/Notification accepted by the queue/u)
  await expect(queued).toBeHidden()
  await toggle.press('Enter')
  await expect(queued).toContainText('session-two')
  await toggle.press('Space')
  await expect(toggle).toBeFocused()
  await expect(queued).toBeHidden()
  await toggle.tap()
  await expect(queued).toBeVisible()
  expect(requests.writes).toEqual([])
})
