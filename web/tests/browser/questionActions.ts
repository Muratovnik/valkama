import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import type { WorkItem } from '@/shared/api/planningModel.ts'

import { boardRoute } from './boardPage.ts'
import { now, workItemRef } from './planningFixtures.ts'
import { placeCardRight } from './workspacePlacement.ts'

export async function openQuestionCard(page: Page, route: string, width: number) {
  if (width !== 1024) {
    await page.goto(route)
    return
  }
  await page.goto(boardRoute())
  await page.locator(`li[data-reference="${workItemRef.reference}"]`).click()
  await placeCardRight(page)
  await expect(page.locator('[data-workspace-side="right"] [data-workspace-card]')).toBeVisible()
}

async function checkRing(action: Locator) {
  await expect(action).toBeFocused()
  await expect(action).toHaveCSS('outline-style', 'solid')
  const clearance = await action.evaluate((button) => {
    const box = button.getBoundingClientRect()
    const style = getComputedStyle(button)
    const ring = Number.parseFloat(style.outlineWidth) + Number.parseFloat(style.outlineOffset)
    let room = Math.min(box.left, innerWidth - box.right, box.top, innerHeight - box.bottom)
    for (let node = button.parentElement; node; node = node.parentElement) {
      const { overflowX, overflowY } = getComputedStyle(node)
      const bounds = node.getBoundingClientRect()
      const x = bounds.left + node.clientLeft
      const y = bounds.top + node.clientTop
      if (overflowX !== 'visible')
        room = Math.min(room, box.left - x, x + node.clientWidth - box.right)
      if (overflowY !== 'visible')
        room = Math.min(room, box.top - y, y + node.clientHeight - box.bottom)
    }
    return room - ring
  })
  expect(clearance).toBeGreaterThanOrEqual(0)
}

export async function checkQuestionActions(panel: Locator, copy: { ask: string; history: string }) {
  const ask = panel.getByRole('button', { name: copy.ask })
  const history = panel.getByRole('button', { name: copy.history })
  for (const action of [ask, history]) {
    await action.evaluate((button) => button.scrollIntoView({ block: 'center' }))
    await action.hover()
    await expect(action).toBeInViewport({ ratio: 1 })
    await expect(action).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    const inset = await action.evaluate((button) => getComputedStyle(button).paddingInlineEnd)
    expect(Number.parseFloat(inset)).toBeGreaterThan(0)
    expect
      .soft(await action.evaluate((button) => getComputedStyle(button).paddingInlineStart))
      .toBe(inset)
  }
  await ask.press('Tab')
  await checkRing(history)
  await history.press('Shift+Tab')
  await checkRing(ask)
}

export function assign(item: WorkItem, session: string, lastSeen = now) {
  const holder = `codex (session ${session})`
  item.revision += 1
  item.claim_ref = holder
  item.claim_state = 'live'
  item.claim = {
    holder,
    session_id: session,
    agent_id: null,
    state: 'live',
    source: 'codex-meta',
    acquired_at: now,
    last_seen: lastSeen,
    expires_at: null,
    executor: {
      session,
      agent: null,
      opened_in: '',
      opened_host: '',
      family: 'codex',
      state: 'live',
    },
  }
}
