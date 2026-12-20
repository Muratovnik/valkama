import { expect } from '@playwright/test'

import { shot } from './boardPage.ts'
import { conversations, openFirstConversation } from './conversationReading.ts'
import { settledBox } from './editorPage.ts'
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
      const middle = feed
        .locator('[data-transcript-entry="sample-child-42"]')
        .getByRole('button', { name: setup.child })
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
