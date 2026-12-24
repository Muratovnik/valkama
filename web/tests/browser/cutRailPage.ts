/**
 * The left panel at its narrowest, from the Settings page, holding two rows whose names it cuts: a
 * task no session is behind, whose name is a link to its card, and a conversation on two tasks,
 * whose number says both. The page the specs of a cut name and of a hint beside the panel read.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { busyFrame, liveRow, liveSession, liveSpace } from '../support/liveFrame.ts'
import { installBackend } from './backend.ts'
import { pass } from './hintFramesPage.ts'
import { installLiveStreams, sessionRow, taskRow } from './liveWorkPage.ts'
import { globalScope, identity } from './planningFixtures.ts'

const SETTINGS = serializePlatformRoute({ module_id: 'settings', scope: globalScope })
/** Cut by the panel at its narrowest, and whole at its widest. */
const LONG_TITLE = 'Inspect the exported list and check its last column'
const CONVERSATION = 'Compare the two exports and list what differs'

/** The panel at its narrowest over both rows. */
export async function openRail(page: Page, width: number, height = 800) {
  await page.setViewportSize({ width, height })
  await installBackend(page)
  const streams = await installLiveStreams(page)
  await page.goto(SETTINGS)
  await expect.poll(() => streams.open()).toHaveLength(1)
  const frame = busyFrame()
  const held = liveSession(identity(301), { state: 'working', title: CONVERSATION })
  const of = { executor: held.executor, state: 'working' } as const
  frame.spaces.push(
    liveSpace(
      'LONG',
      [
        liveRow('LONG-1', { title: LONG_TITLE, state: 'working' }),
        liveRow('LONG-2', { ...of, title: 'Compare the exports' }),
        liveRow('LONG-3', { ...of, title: 'List the differences' }),
      ],
      { sessions: [held] },
    ),
  )
  await streams.live(frame)
  const edge = page.getByRole('separator', { name: 'Navigation width' })
  await edge.focus()
  await page.keyboard.press('Home')
  await edge.blur()
  const row = taskRow(page, 'LONG-1')
  await row.scrollIntoViewIfNeeded()
  await pass(page, 300)
  const title = row.locator('[data-tooltip]').filter({ hasText: LONG_TITLE })
  await expect(title).toBeVisible()
  await page.evaluate(() => document.fonts.ready)
  await expect
    .poll(() => title.evaluate((node) => node.scrollWidth > node.clientWidth + 1))
    .toBe(true)
  const conversation = sessionRow(page, held.session)
  return {
    /** The number of the first of the conversation's two tasks, whose hint names both. */
    conversation,
    conversationTitle: conversation.getByText(CONVERSATION, { exact: true }),
    edge,
    number: conversation.getByRole('link', { name: 'LONG-2', exact: true }),
    row,
    title,
  }
}
