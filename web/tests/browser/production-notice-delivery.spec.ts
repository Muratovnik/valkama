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

test('a card tells a missing confirmation from an entry meant for nobody', async ({ page }) => {
  const session = '019a2b3c-4d5e-7000-8000-000000000001'
  const { drawer, backend } = await openQuestion(page, [])
  backend.item.claim = {
    holder: `worker-b (session ${session})`,
    state: 'live',
    session_id: session,
    agent_id: null,
    source: 'claude-hook',
    acquired_at: '2026-08-13T08:00:00Z',
    last_seen: '2026-08-13T11:00:00Z',
    expires_at: null,
  }
  const person = { by_person: true, author: 'user' }
  const told = { ...receipt, client: 'claude' as const, session, state: 'hook_output' as const }
  backend.item.comments.push(
    root(1, 'Told with a receipt', { ...person, delivery: [told] }),
    root(2, 'Told without a trace', person),
    reply(3, 2, 'A word back', { author_session: { client: 'claude', session_id: session } }),
    root(4, 'A note of another agent'),
    root(5, 'A question past the limit', {
      awaits_reply: true,
      answered: false,
      delivery: [{ ...told, state: 'wake_limit' }],
    }),
  )
  await page.reload()
  const thread = (words: string) => drawer.locator('[data-thread]').filter({ hasText: words })
  const delivery = (words: string) =>
    thread(words).getByRole('button', { name: /^Notification delivery/u })
  await expect(delivery('Told with a receipt')).toHaveText('Notification delivery')
  await expect(delivery('Told without a trace')).toHaveText('Notification delivery: not confirmed')
  await expect(delivery('A note of another agent')).toHaveCount(0)
  const held = thread('A question past the limit').getByRole('status')
  await expect(held.filter({ hasText: session })).toContainText('the hourly wake limit is spent')
  await delivery('Told without a trace').click()
  await expect(thread('Told without a trace').getByRole('listitem').first()).toContainText(
    'but the agent replied in this thread',
  )
})
