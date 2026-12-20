import { expect } from '@playwright/test'

import { shot } from './boardPage.ts'
import { conversations, openFirstConversation } from './conversationReading.ts'
import { settledBox } from './editorPage.ts'
import { inSightClear } from './heldWrite.ts'
import { openCard } from './openSessionPage.ts'
import { transcriptFixture } from './sessionTranscriptFixture.ts'
import { test } from './test.ts'

for (const setup of conversations) {
  for (const width of [1920, 1280, 760, 390]) {
    test(`87 loaded subagents share space with the conversation in ${setup.locale} at ${width}`, async ({
      page,
    }, info) => {
      await openCard(page, { ...setup, width })
      await page.setViewportSize({ width, height: 911 })
      const calls = await transcriptFixture(page, false, 87)
      const panel = await openFirstConversation(page, setup)
      const feed = panel.getByRole('region', { name: setup.feed, exact: true })
      const links = feed.getByRole('button', {
        name: /(?:Conversation links|Ссылки на беседы) \(87\).*Review 1 … Review 87/u,
      })
      await expect(links).toBeInViewport()
      await expect(links).toHaveAttribute('aria-expanded', 'false')
      const mentions = feed.getByRole('button', { name: setup.child })
      await expect(mentions).toHaveCount(0)
      const children = panel.locator('.transcript-children')
      const toggle = children.getByRole('button', { name: /\(87\)/u })
      await expect(feed.getByText('All reviews complete.')).toBeInViewport()
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await expect(children.getByRole('navigation')).toHaveCount(0)
      const readChild = () => calls.some((query) => query.get('agent_id')?.startsWith('sample-'))
      expect(readChild()).toBe(false)
      const full = await settledBox(feed)
      await toggle.press('Enter')
      const list = children.getByRole('navigation')
      await expect(list.getByRole('button')).toHaveCount(87)
      await expect(list.locator('.branch-activity')).toHaveCount(0)
      const reduced = await settledBox(feed)
      await expect(feed.getByText('All reviews complete.')).toBeInViewport()
      const above = await settledBox(children)
      expect(above.y + above.height).toBeLessThanOrEqual(reduced.y + 1)
      expect(reduced.height).toBeGreaterThan(full.height / 2)
      expect(reduced.height).toBeLessThan(full.height)
      expect(await children.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true)
      expect(
        await panel.evaluate((node) => node.scrollWidth - node.clientWidth),
      ).toBeLessThanOrEqual(1)
      await page.screenshot(shot(info, `many-children-${setup.locale}-${width}.png`))
      const last = list.getByRole('button', { name: /Review 87.*sample-child-87/u })
      const spill = await last
        .locator('.child-id')
        .evaluate((node) => node.scrollWidth - node.clientWidth)
      expect(spill).toBeLessThanOrEqual(1)
      await last.focus()
      expect(readChild()).toBe(false)
      await last.press('Enter')
      await expect(panel.getByText('Fictional child response')).toBeVisible()
      expect(calls.some((query) => query.get('agent_id') === 'sample-child-87')).toBe(true)
      await panel.getByRole('button', { name: setup.parent }).click()
      await expect(last).toBeFocused()
      await toggle.press('Space')
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await expect(list).toBeHidden()
      await links.press('Enter')
      await expect(mentions).toHaveCount(87)
      const middle = feed.getByRole('button', {
        name: `${setup.child} · Review 42 · sample-child-42`,
        exact: true,
      })
      await middle.press('Enter')
      await expect(panel.getByText('Fictional child response')).toBeVisible()
      expect(calls.some((query) => query.get('agent_id') === 'sample-child-42')).toBe(true)
      await panel.getByRole('button', { name: setup.parent }).click()
      await expect(middle).toBeFocused()
      await expect(middle).toBeInViewport()
      await expect(links).toHaveAttribute('aria-expanded', 'true')
      await links.press('Space')
      await expect(mentions).toHaveCount(0)
    })
  }
}

for (const { source, disclosure, branch } of [
  { source: 'list', disclosure: /Subagents \(87\)/u, branch: /Review 87.*sample-child-87/u },
  {
    source: 'history',
    disclosure: /Conversation links \(87\)/u,
    branch: /Review 42.*sample-child-42/u,
  },
]) {
  test(`return after resize shows the selected branch in the ${source}`, async ({ page }, info) => {
    const setup = conversations[0]
    await openCard(page, { ...setup, width: 1280 })
    await page.setViewportSize({ width: 1280, height: 911 })
    await transcriptFixture(page, false, 87)
    const panel = await openFirstConversation(page, setup)
    const toggle = panel.getByRole('button', { name: disclosure })
    await toggle.press('Enter')
    const entry = panel.getByRole('button', { name: branch })
    await entry.click()
    await expect(panel.getByText('Fictional child response')).toBeVisible()
    await page.setViewportSize({ width: 320, height: 540 })
    await panel.getByRole('button', { name: setup.parent }).press('Enter')
    await expect(entry).toBeFocused()
    await page.screenshot(shot(info, `returned-${source}.png`))
    await expect.poll(() => inSightClear(entry)).toBe(true)
  })
}

test('a tab resumes its branch and an explicit holder link restores parent messages', async ({
  page,
}) => {
  const setup = conversations[0]
  await openCard(page, { ...setup, width: 390 })
  await transcriptFixture(page, true)
  const panel = await openFirstConversation(page, setup)
  const tabs = page.getByRole('tablist', { name: 'Open tabs' })
  const card = tabs.getByRole('tab', { name: /MAIN-264/u })
  const reader = tabs.getByRole('tab', { name: /6f1c2a8e/u })
  const feed = panel.getByRole('region', { name: setup.feed, exact: true })
  await feed.getByRole('button', { name: setup.child }).click()
  await expect(feed).toContainText('Fictional child response')
  await card.click()
  await reader.click()
  await expect(feed).toContainText('Fictional child response')
  await card.click()
  await page.locator('.card-holder').getByRole('button', { name: setup.read }).click()
  await expect(feed).toContainText('Which check failed?')
  await expect(feed).not.toContainText('Fictional child response')
  await expect(reader).toHaveAttribute('aria-selected', 'true')
})
