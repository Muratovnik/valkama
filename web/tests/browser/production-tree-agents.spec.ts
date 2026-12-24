import { expect } from '@playwright/test'

import { noUsage, PARENT_SESSION, richUsage, usageAnswer } from '../fixtures/usage.ts'
import { CARD, PARENTS } from './agentsUsagePage.ts'
import { installBackend } from './backend.ts'
import { shot } from './boardPage.ts'
import { workspaceConversation } from './conversationReading.ts'
import { transcriptFixture } from './sessionTranscriptFixture.ts'
import { test } from './test.ts'
import { visibleCard } from './workspacePage.ts'

for (const kind of ['goal', 'stage'] as const) {
    test(`${kind} with only descendant runs opens the exact agent`, async ({
      page,
    }, info) => {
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
      const calls = await transcriptFixture(page)
      await page.goto(CARD)
      const card = visibleCard(page)
      await expect(card).toBeVisible()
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
      await page.screenshot(shot(info, `${kind}-tree-agents.png`))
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
    })
}
