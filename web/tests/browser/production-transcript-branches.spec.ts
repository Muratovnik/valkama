/**
 * The agents a conversation launched, in their pane: beside the conversation where there is room
 * for both, over it where there is none, with the way back to the line they were opened from.
 */
import { expect } from '@playwright/test'

import { shot } from './boardPage.ts'
import { conversations, openFirstConversation } from './conversationReading.ts'
import { settledBox } from './editorPage.ts'
import { inSightClear } from './heldWrite.ts'
import { nameIn, openCard } from './openSessionPage.ts'
import { transcriptFixture } from './sessionTranscriptFixture.ts'
import { test } from './test.ts'

for (const setup of conversations) {
  for (const width of [1920, 1280, 760, 390]) {
    test(`114 agents scroll in their own list and lead back in ${setup.locale} at ${width}`, async ({
      page,
    }, info) => {
      await openCard(page, { ...setup, width })
      await page.setViewportSize({ width, height: 911 })
      const calls = await transcriptFixture(page, false, 114)
      const panel = await openFirstConversation(page, setup)
      const feed = panel.getByRole('region', { name: setup.feed, exact: true })
      const said = feed.getByText('All reviews complete.')
      await expect(said).toBeInViewport()
      const agents = panel.getByRole('button', {
        name: setup.branches.replace('2', '114'),
        exact: true,
      })
      await expect(agents).toHaveAttribute('aria-expanded', 'false')
      const readChild = () => calls.some((query) => query.get('agent_id')?.startsWith('sample-'))
      expect(readChild()).toBe(false)
      await agents.press('Enter')
      const pane = panel.getByRole('region', { name: setup.pane, exact: true })
      const list = pane.locator('[data-agents-list]')
      const rows = list.getByRole('button')
      await expect(rows).toHaveCount(114)
      expect(await list.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true)
      for (const box of [list, panel])
        expect(await box.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThan(2)
      await page.screenshot(shot(info, `many-children-${setup.locale}-${width}.png`))
      const last = rows.filter({ hasText: 'Review 114' })
      await last.focus()
      expect(readChild()).toBe(false)
      await last.press('Enter')
      await expect(pane.getByText('Fictional child response')).toBeVisible()
      expect(calls.some((query) => query.get('agent_id') === 'sample-child-114')).toBe(true)
      await pane.getByRole('button', { name: setup.allAgents }).click()
      await expect(last).toBeFocused()
      await expect(last).toBeInViewport()
      await pane.getByRole('button', { name: setup.closeAgents }).click()
      await expect(agents).toBeFocused()
      await expect(said).toBeInViewport()

      // In the journal the same agents stand behind one line, each a way to its conversation.
      const links = feed.getByRole('button', { name: /^114 .*Review 1 · Review 2/u })
      await expect(links).toHaveAttribute('aria-expanded', 'false')
      const mentions = feed.getByRole('button', { name: setup.child })
      await expect(mentions).toHaveCount(0)
      await links.press('Enter')
      await expect(mentions).toHaveCount(114)
      const middle = feed.getByRole('button', { name: `${setup.child} · Review 42`, exact: true })
      await middle.press('Enter')
      await expect(pane.getByText('Fictional child response')).toBeVisible()
      expect(calls.some((query) => query.get('agent_id') === 'sample-child-42')).toBe(true)
      await pane.getByRole('button', { name: setup.closeAgents }).click()
      await expect(middle).toBeFocused()
      await expect(middle).toBeInViewport()
      await expect(links).toHaveAttribute('aria-expanded', 'true')
      await links.press('Space')
      await expect(mentions).toHaveCount(0)
    })
  }
}

test('the agents stand beside the conversation from 1040px of room, and cover it below', async ({
  page,
}, info) => {
  const setup = conversations[0]
  await openCard(page, { ...setup, width: 1600 })
  await transcriptFixture(page, true)
  const panel = await openFirstConversation(page, setup)
  // The conversation shares the window with the card, half and half.
  const { width: half } = await settledBox(panel)
  const give = async (room: number) => {
    await page.setViewportSize({ width: 1600 + 2 * (room - half), height: 900 })
    const box = await settledBox(panel)
    expect(box.width).toBe(room)
    return box
  }
  await give(1040)
  const feed = panel.getByRole('region', { name: setup.feed, exact: true })
  const pane = panel.getByRole('region', { name: setup.pane, exact: true })
  await panel.getByRole('button', { name: setup.branches, exact: true }).click()
  await expect(feed).toBeVisible()
  const conversation = await settledBox(feed)
  const beside = await settledBox(pane)
  expect(beside.x).toBeGreaterThanOrEqual(conversation.x + conversation.width - 1)
  expect(conversation.width).toBeGreaterThan(beside.width)
  await page.screenshot(shot(info, 'agents-beside.png'))

  const below = await give(1039)
  await expect(feed).toBeHidden()
  const over = await settledBox(pane)
  expect(over.x).toBe(below.x)
  expect(over.width).toBe(below.width)
  await page.screenshot(shot(info, 'agents-over.png'))
  await pane.getByRole('button', { name: setup.closeAgents }).click()
  await expect(feed).toBeVisible()
})

for (const { source, disclosure, branch, back, count } of [
  {
    source: 'list',
    disclosure: 'Agents: 18',
    branch: /^Review 18/u,
    back: 'All agents',
    count: 18,
  },
  {
    source: 'history',
    count: 87,
    disclosure: /^87 links to conversations/u,
    branch: 'Open the agent’s conversation · Review 42',
    back: 'Close agents',
  },
]) {
  test(`return after resize shows the selected agent in the ${source}`, async ({ page }, info) => {
    const setup = conversations[0]
    await openCard(page, { ...setup, width: 1280 })
    await page.setViewportSize({ width: 1280, height: 911 })
    await transcriptFixture(page, false, count)
    const panel = await openFirstConversation(page, setup)
    const toggle = panel.getByRole('button', { name: disclosure })
    await toggle.press('Enter')
    const entry = panel.getByRole('button', { name: branch })
    await entry.click()
    await expect(panel.getByText('Fictional child response')).toBeVisible()
    await page.setViewportSize({ width: 320, height: 540 })
    await panel.getByRole('button', { name: back }).press('Enter')
    await expect(entry).toBeFocused()
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 540 })
      await expect.poll(() => inSightClear(entry, 'ring')).toBe(true)
      await page.screenshot(shot(info, `returned-${source}-${width}.png`))
    }
    await expect(
      panel.getByRole('button', { name: `Agents: ${count}`, exact: true }),
    ).toBeInViewport({ ratio: 1 })
  })
}

test('a tab keeps the agent open in it, and a link to the conversation itself closes the agents', async ({
  page,
}) => {
  const setup = conversations[0]
  await openCard(page, { ...setup, width: 390 })
  await transcriptFixture(page, true)
  const panel = await openFirstConversation(page, setup)
  const tabs = page.getByRole('tablist', { name: 'Open tabs' })
  const card = tabs.getByRole('tab', { name: /MAIN-264/u })
  const reader = tabs.getByRole('tab', { name: /Review notes/u })
  const feed = panel.getByRole('region', { name: setup.feed, exact: true })
  const pane = panel.getByRole('region', { name: setup.pane, exact: true })
  await feed.getByRole('button', { name: setup.child }).click()
  await expect(pane).toContainText('Fictional child response')
  await card.click()
  await reader.click()
  await expect(pane).toContainText('Fictional child response')
  await card.click()
  await nameIn(page.locator('.drawer .card-holder')).click()
  await expect(reader).toHaveAttribute('aria-selected', 'true')
  await expect(pane).toHaveCount(0)
  await expect(feed.getByText('Fictional message 26')).toBeInViewport()
})
