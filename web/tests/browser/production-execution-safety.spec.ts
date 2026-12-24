import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import { noUsage, PARENT_SESSION, richUsage, usageAnswer } from '../fixtures/usage.ts'
import { CARD, PARENTS } from './agentsUsagePage.ts'
import { installBackend } from './backend.ts'
import { shot } from './boardPage.ts'
import { workspaceConversation } from './conversationReading.ts'
import { enableExecutionTab, executionHistory } from './executionFixtures.ts'
import { failRead, heldWrites } from './heldWrite.ts'
import { transcriptFixture } from './sessionTranscriptFixture.ts'
import { test } from './test.ts'
import { visibleCard } from './workspacePage.ts'

async function checkHistoryOnly(card: Locator) {
  await card.getByRole('tab', { name: 'Execution', exact: true }).click()
  await expect(card).toContainText('The route is dispatched')
  await expect(card.getByRole('button', { name: /Start an attempt/u })).toHaveCount(0)
  await card.getByRole('tab', { name: 'Overview', exact: true }).click()
}
async function checkHidden(card: Locator) {
  await expect(card).toBeVisible()
  await expect(card.getByRole('tab', { name: 'Execution', exact: true })).toHaveCount(0)
}

for (const kind of ['goal', 'stage'] as const) {
  for (const [enabled, prepare, check] of [
    [true, enableExecutionTab, checkHistoryOnly],
    [false, async () => {}, checkHidden],
  ] as const) {
    test(`${kind} with only descendant runs opens the exact agent, execution enabled=${String(enabled)}`, async ({
      page,
    }, info) => {
      await prepare(page)
      await page.setViewportSize({ width: kind === 'goal' ? 1280 : 390, height: 900 })
      await installBackend(page, {
        agents: () => [],
        card: (read) => ({ ...read, kind }),
        sessionNames: PARENTS,
      })
      await page.route('**/api/planning/work-item/usage?*', (route) => {
        const scope = new URL(route.request().url()).searchParams.get('scope')
        return route.fulfill({
          json: usageAnswer(scope === 'tree' ? richUsage({ scope: 'tree' }) : noUsage()),
        })
      })
      const launches = await heldWrites(page, '/api/execution/launch')
      const calls = await transcriptFixture(page)
      await page.goto(CARD)
      const card = visibleCard(page)
      await check(card)
      await card.getByRole('tab', { name: 'Agents 2', exact: true }).click()
      await expect(card.getByRole('tab', { name: 'Agents 2', exact: true })).toHaveAttribute(
        'aria-selected',
        'true',
      )
      await expect(card.getByText('Agents in this work tree', { exact: true })).toBeVisible()
      // The one run that is a subagent's opens; the main one is its parent's own.
      const child = card.locator('.tree-agent').getByRole('button')
      await expect(child).toHaveText('Subagent')
      await expect(card.getByRole('button', { name: 'Export session', exact: true })).toBeVisible()
      await child.focus()
      await page.screenshot(shot(info, `${kind}-tree-agents-${String(enabled)}.png`))
      await child.press('Enter')
      const reader = workspaceConversation(page, 'Conversation')
      await expect(reader).toBeVisible()
      await expect
        .poll(() =>
          calls.some(
            (q) =>
              q.get('session_id') === PARENT_SESSION &&
              q.get('agent_id') === 'agent00000000000' &&
              !q.has('progress'),
          ),
        )
        .toBe(true)
      // Beside its card the conversation is closed from inside: the card keeps the focus.
      await reader.getByRole('region', { name: 'Conversation', exact: true }).press('Escape')
      await expect(child).toBeFocused()
      expect(launches.sent).toEqual([])
      launches.release()
    })
  }
}

test('a lost stop answer is checked with reads, even if the first status read fails', async ({
  page,
}, info) => {
  await enableExecutionTab(page)
  await installBackend(page)
  const running = {
    ...executionHistory,
    executions: executionHistory.executions.map((row) => ({
      ...row,
      presence: 'live',
      status: 'running',
      outcome: '',
      exit_code: null,
      result: null,
    })),
  }
  let answer: 'live' | 'offline' | 'terminal' = 'live'
  await page.route('**/api/execution/history*', (route) => {
    if (answer === 'offline') return failRead(route)
    return route.fulfill({ json: answer === 'live' ? running : executionHistory })
  })
  const write = await heldWrites(page, '/api/execution/stop', failRead)
  await page.goto(CARD)
  const card = visibleCard(page)
  await card.getByRole('tab', { name: 'Execution', exact: true }).click()
  const stop = card.getByRole('button', { name: 'Stop', exact: true })
  const check = card.getByRole('button', { name: 'Check status', exact: true })
  await stop.press('Enter')
  await expect.poll(() => write.sent.length).toBe(1)
  await expect(stop).toBeDisabled()
  write.release()
  await expect(card.getByRole('alert')).toContainText('Check the status')
  await expect(check).toBeEnabled()
  await expect(stop).toBeDisabled()
  await page.screenshot(shot(info, 'stop-unconfirmed.png'))
  answer = 'offline'
  await check.press('Enter')
  await expect(card.getByRole('alert')).toHaveCount(2)
  await expect(stop).toBeDisabled()
  answer = 'terminal'
  await check.press('Enter')
  await expect(check).toHaveCount(0)
  await expect(stop).toHaveCount(0)
  await expect(card.getByRole('button', { name: /Start an attempt/u })).toBeEnabled()
  expect(write.sent).toEqual([
    {
      work_item: executionHistory.work_item,
      execution_id: executionHistory.executions[0].execution_id,
    },
  ])
})
