import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { openCard, openedLinks } from './openSessionPage.ts'
import { test } from './test.ts'

async function transcriptFixture(page: Page) {
  const calls: URLSearchParams[] = []
  await page.route('**/api/session-transcript?**', async (route) => {
    const params = new URL(route.request().url()).searchParams
    calls.push(params)
    const call = { id: 'call', kind: 'tool', name: 'List files', pair_id: 'a'.repeat(24) }
    const result = {
      id: 'result',
      kind: 'result',
      pair_id: call.pair_id,
      status: 'ok',
      detail_token: 'sample-output',
    }
    const child = {
      id: 'child',
      kind: 'subagent',
      name: 'Review',
      child: { client: 'claude', session_id: params.get('session_id'), agent_id: 'sample-child' },
    }
    const messages = Array.from({ length: 27 }, (_, index) => ({
      id: `message-${index}`,
      kind: 'user',
      text: `Fictional message ${index}`,
    }))
    let entries: object[] = [...messages, call, result, child]
    if (params.get('agent_id'))
      entries = [
        { id: 'review', kind: 'assistant', text: '**Fictional child response** with `code`.' },
      ]
    else if (params.has('before'))
      entries = [{ id: 'earlier', kind: 'user', text: 'Fictional earlier page' }]
    else if (params.get('after') === 'following')
      entries = [{ id: 'next', kind: 'assistant', text: 'New fictional message' }]
    else if (params.get('after') === 'more')
      entries = [{ id: 'last', kind: 'assistant', text: 'Final fictional message' }]
    await route.fulfill({
      json: params.has('detail')
        ? { text: '<img src=x onerror=alert(1)>', truncated: false }
        : {
            state: 'ready',
            entries,
            before: params.has('before') ? null : 'preceding',
            after: params.get('after') === 'following' ? 'more' : 'following',
            live: !params.has('agent_id') && !params.has('after'),
            has_newer: params.get('after') === 'following',
            skipped: 0,
          },
    })
  })
  return calls
}

for (const setup of [
  {
    width: 1280,
    locale: 'en' as const,
    read: /Read transcript for/,
    panel: 'Session transcript',
    earlier: 'Show earlier entries',
    output: 'Tool output',
    child: 'Read subagent transcript',
    parent: 'Back to parent conversation',
    agents: 'Agents 3',
  },
  {
    width: 390,
    locale: 'ru' as const,
    read: /Читать переписку ·/,
    panel: 'Переписка сессии',
    earlier: 'Показать более ранние записи',
    output: 'Вывод инструмента',
    child: 'Читать переписку субагента',
    parent: 'К разговору родительской сессии',
    agents: /Агент.*3/u,
  },
]) {
  test(`reads a bounded parent and child conversation at ${setup.width}`, async ({ page }) => {
    await openCard(page, setup)
    await page.setViewportSize({ width: setup.width, height: 900 })
    const calls = await transcriptFixture(page)
    await page.clock.install()
    await page.getByRole('tab', { name: setup.agents }).click()
    await page.locator('.drawer .agents').getByRole('button', { name: setup.read }).first().click()
    const panel = page.getByRole('dialog', { name: setup.panel })
    const viewport = page.viewportSize()
    const dialogBox = await panel.boundingBox()
    expect(dialogBox?.width).toBeGreaterThan(Math.min(setup.width * 0.9, 800))
    expect(dialogBox?.height).toBeGreaterThan((viewport?.height ?? 0) * 0.8)
    await expect(panel.getByRole('listitem')).toHaveCount(30)
    const paired = panel.getByRole('listitem').filter({ hasText: 'List files' })
    await expect(paired).toHaveCount(2)
    await expect(paired.filter({ hasText: '#aaaaaaaa' })).toHaveCount(2)
    expect(calls.filter((query) => query.has('detail'))).toHaveLength(0)
    await page.clock.fastForward(3100)
    await expect(panel.getByText('Final fictional message')).toBeVisible()
    await expect(panel.getByRole('listitem')).toHaveCount(32)
    await panel.getByRole('button', { name: setup.output }).click()
    await expect(panel.getByText('<img src=x onerror=alert(1)>')).toBeVisible()
    expect(calls.filter((query) => query.get('detail') === 'sample-output')).toHaveLength(1)
    await panel.getByRole('button', { name: setup.earlier }).click()
    await expect(panel.getByText('Fictional earlier page')).toBeVisible()
    await panel.getByRole('button', { name: setup.child }).click()
    await expect(panel.locator('strong', { hasText: 'Fictional child response' })).toBeVisible()
    await expect(panel.locator('code', { hasText: 'code' })).toBeVisible()
    await panel.getByRole('button', { name: setup.parent }).click()
    await expect(panel.getByRole('button', { name: setup.child })).toBeFocused()
    await expect(panel.getByText('Fictional earlier page')).toBeAttached()
    expect(await openedLinks(page)).toEqual([])
  })
}
