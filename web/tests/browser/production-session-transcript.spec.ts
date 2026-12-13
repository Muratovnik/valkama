import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { shot } from './boardPage.ts'
import { expectExpandedMeasurement } from './conversationReading.ts'
import { settledBox } from './editorPage.ts'
import { openCard, openedLinks } from './openSessionPage.ts'
import { workItemRef } from './planningFixtures.ts'
import {
  sampleOutput,
  shortConversation,
  toolName,
  transcriptCall,
  transcriptFixture,
  transcriptResult,
} from './sessionTranscriptFixture.ts'
import { test } from './test.ts'

async function expectReadable(entry: Locator) {
  await expect(entry).toBeInViewport({ ratio: 0.99 })
  const clear = await entry.evaluate((element) => {
    const { left, top, width } = element.getBoundingClientRect()
    return element.contains(document.elementFromPoint(left + width / 2, top + 2))
  })
  expect(clear).toBe(true)
}

const conversations = [
  {
    locale: 'en' as const,
    read: /Read transcript for/,
    panel: 'Session transcript',
    destination: 'Open in VS Code',
    feed: 'Conversation',
    output: 'Tool output',
    child: 'Read subagent transcript',
    children: 'Subagents (2)',
    ended: 'Ended',
    parent: 'Back to parent conversation',
    agents: 'Agents 3',
    navigate: 'Jump within conversation',
    loaded: 'In loaded entries',
    user: 'Last user message',
    error: 'Last tool error',
    assistant: 'Last assistant message',
    speaker: 'Assistant',
    expand: 'Show all',
    collapse: 'Show less',
    back: 'Back to reading position',
  },
  {
    locale: 'ru' as const,
    read: /Читать переписку, /,
    panel: 'Переписка сессии',
    destination: 'Открыть в VS Code',
    feed: 'Разговор',
    output: 'Вывод инструмента',
    child: 'Читать переписку субагента',
    children: 'Субагенты (2)',
    ended: 'Завершён',
    parent: 'К разговору родительской сессии',
    agents: /Агент.*3/u,
    navigate: 'Перейти в переписке',
    loaded: 'Среди загруженных записей',
    user: 'Последнее сообщение пользователя',
    error: 'Последняя ошибка инструмента',
    assistant: 'Последний ответ ассистента',
    speaker: 'Ассистент',
    expand: 'Показать полностью',
    collapse: 'Свернуть',
    back: 'Вернуться к месту чтения',
  },
]

test('a short conversation keeps the active turn by the last entry and reports gaps separately', async ({
  page,
}) => {
  await openCard(page, { locale: 'en', width: 1280 })
  await shortConversation(page)
  await page.getByRole('tab', { name: 'Agents 3' }).click()
  await page
    .getByRole('button', { name: /Read transcript for/ })
    .first()
    .click()
  const panel = page.getByRole('dialog', { name: 'Session transcript' })
  const last = panel.getByRole('listitem').filter({ hasText: 'Checking the report' })
  const active = panel.getByRole('status').filter({ hasText: 'Session active' })
  const gap = panel.getByRole('note').filter({ hasText: 'Skipped records: 1' })
  await expect(gap).toBeInViewport()
  await expect(active).toBeInViewport()
  const line = await settledBox(last)
  const activity = await settledBox(active)
  expect(activity.y).toBeGreaterThanOrEqual(line.y + line.height)
  expect(activity.y - line.y - line.height).toBeLessThanOrEqual(activity.height * 2)
})

for (const setup of conversations.flatMap((labels) =>
  [390, 720, 1280].map((width) => ({ ...labels, width })),
)) {
  test(`picks a named subagent and returns to the same parent line in ${setup.locale} at ${setup.width}`, async ({
    page,
  }, info) => {
    await openCard(page, setup)
    await page.setViewportSize({ width: setup.width, height: 844 })
    const calls = await transcriptFixture(page, true)
    await page.getByRole('tab', { name: setup.agents }).click()
    await expect(page.getByText('Check the menu labels').first()).toBeInViewport()
    await page.screenshot(shot(info, `tools-${setup.locale}-${setup.width}.png`))
    await page
      .getByRole('tabpanel', { name: setup.agents })
      .getByRole('button', { name: setup.read })
      .first()
      .click()
    const panel = page.getByRole('dialog', { name: setup.panel })
    const list = panel.getByRole('navigation', { name: setup.children })
    const choices = list.getByRole('button')
    await expect(choices).toHaveCount(2)
    const chosen = list.getByRole('button', { name: /Review labels/u })
    await expect(chosen).toContainText(setup.ended)
    await expect(chosen).toBeInViewport()
    const line = panel.getByText('Fictional message 12', { exact: true })
    await line.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const before = await settledBox(line)
    await expectReadable(choices.first())
    const geometry = await choices.evaluateAll((buttons) =>
      buttons.map((button) => ({
        left: button.getBoundingClientRect().left,
        spill: button.scrollWidth - button.clientWidth,
      })),
    )
    expect(geometry).toHaveLength(2)
    expect(Math.abs(geometry[0].left - geometry[1].left)).toBeLessThanOrEqual(1)
    expect(Math.max(...geometry.map((row) => row.spill))).toBeLessThanOrEqual(1)
    await page.screenshot(shot(info, `children-${setup.locale}-${setup.width}.png`))
    await chosen.press('Enter')
    await expect(panel.getByText('All labels reviewed')).toBeInViewport()
    const childReads = calls.filter((query) => query.has('agent_id') && !query.has('progress'))
    expect(childReads.map((query) => query.get('agent_id'))).toEqual(['another-child'])
    await panel.getByRole('button', { name: setup.parent }).click()
    await expect(chosen).toBeFocused()
    const after = await settledBox(line)
    expect(Math.abs(after.y - before.y)).toBeLessThan(2)
    await panel.getByRole('button', { name: setup.children }).click()
    await expect(list).toBeHidden()
    await expect(line).toBeInViewport()
  })
}

for (const setup of conversations) {
  const width = setup.locale === 'ru' ? 390 : 1280

  const openTranscript = async (page: Page) => {
    await openCard(page, { ...setup, width })
    await page.setViewportSize({ width, height: width === 390 ? 844 : 720 })
    const calls = await transcriptFixture(page, true)
    await page.getByRole('tab', { name: setup.agents }).click()
    await page.locator('.drawer .agents').getByRole('button', { name: setup.read }).first().click()
    return { calls, panel: page.getByRole('dialog', { name: setup.panel }) }
  }

  test(`keeps the assistant's table and exact command readable after expansion at ${width}`, async ({
    page,
  }, info) => {
    const { panel } = await openTranscript(page)
    const answer = panel.getByRole('listitem').filter({ hasText: 'Long example.' })
    await expect(answer.getByText(setup.speaker, { exact: true })).toBeVisible()
    const more = answer.getByRole('button', { name: setup.expand, exact: true })
    await expect(more).toHaveAttribute('aria-expanded', 'false')
    await more.click()
    await expectExpandedMeasurement(answer, panel, info, `reading-assistant-${width}.png`)
    await answer.getByRole('button', { name: setup.collapse, exact: true }).click()
    await expect(more).toHaveAttribute('aria-expanded', 'false')
  })

  test(`jump to a loaded message or failed tool and back across a prepend at ${width}`, async ({
    page,
  }, info) => {
    const { calls, panel } = await openTranscript(page)
    const trigger = panel.getByRole('button', { name: setup.navigate })
    const item = (name: string) => page.getByRole('menuitem', { name, exact: true })
    const row = (text: string) => panel.getByRole('listitem').filter({ hasText: text })
    const tail = panel.getByRole('button', { name: setup.child })
    await expect(tail).toBeInViewport()
    const reading = row('Fictional message 12')
    await reading.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    const start = await settledBox(reading)
    const distance = () =>
      reading.evaluate((entry, y) => Math.abs(entry.getBoundingClientRect().top - y), start.y)
    await expect(tail).not.toBeInViewport()
    await trigger.press('Enter')
    await expect(page.getByText(setup.loaded, { exact: true })).toBeVisible()
    await expect(item(setup.back)).toBeDisabled()
    await expect(item(setup.error)).toBeInViewport()
    await page.screenshot(shot(info, `jumps-${width}.png`))
    await item(setup.user).press('Enter')
    await expect(row('Fictional earlier page')).toBeAttached()
    await expect(row('Which check failed?')).toBeFocused()
    await expectReadable(row('Which check failed?'))
    await trigger.click()
    await item(setup.error).click()
    await expect(row('Check the title')).toBeFocused()
    await expectReadable(row('Check the title'))
    expect(calls.filter((query) => query.has('detail'))).toHaveLength(0)
    await trigger.click()
    await item(setup.assistant).click()
    const answer = row('Fictional message 26')
    await expect(answer).toBeFocused()
    await expectReadable(answer.getByText(setup.speaker, { exact: true }))
    const timestamp = answer.getByRole('time')
    await expect(timestamp).toHaveAttribute('datetime', '2026-07-14T08:30:01Z')
    await expectReadable(timestamp)
    await tail.click()
    await expect(panel.getByText('Fictional child response')).toBeVisible()
    await trigger.click()
    await expect(item(setup.error)).toBeDisabled()
    await expect(item(setup.back)).toBeDisabled()
    await item(setup.user).click()
    await expect(row('Which files changed?')).toBeFocused()
    await panel.getByRole('button', { name: setup.parent }).click()
    await expect.poll(distance).toBeGreaterThan(100)
    await trigger.press('Enter')
    await item(setup.back).press('Enter')
    await expect.poll(distance).toBeLessThan(2)
    await trigger.click()
    await expect(item(setup.back)).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(trigger).toBeFocused()
    await expect(panel).toBeVisible()
  })
}

for (const setup of conversations.flatMap((labels) =>
  [390, 1024, 1280, 1440].map((width) => ({ ...labels, width })),
)) {
  test(`reads a bounded parent and child conversation in ${setup.locale} at ${setup.width}`, async ({
    page,
  }) => {
    await openCard(page, setup)
    await page.setViewportSize({ width: setup.width, height: 900 })
    const calls = await transcriptFixture(page)
    await page.clock.install()
    await page.getByRole('tab', { name: setup.agents }).click()
    const entry = page.locator('.drawer .agents').getByRole('button', { name: setup.read }).first()
    await expect(entry).toHaveClass(/agent-group-id/u)
    await expect(entry).not.toHaveText('')
    await entry.click()
    const panel = page.getByRole('dialog', { name: setup.panel })
    const viewport = page.viewportSize()
    const dialogBox = await panel.boundingBox()
    expect(dialogBox?.width).toBeGreaterThan(Math.min(setup.width * 0.9, 800))
    expect(dialogBox?.height).toBeGreaterThan((viewport?.height ?? 0) * 0.8)
    await expect(panel.getByRole('listitem')).toHaveCount(29)
    const navigate = panel.getByRole('button', { name: setup.navigate })
    await navigate.click()
    await expect(page.getByRole('menuitem', { name: setup.error })).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(navigate).toBeFocused()
    const open = panel.getByRole('button', { name: setup.destination, exact: true })
    await expect(open).toHaveText('')
    const close = panel.locator('.overlay-header-close')
    const copy = panel.locator('.overlay-header .session-copy')
    const surfaces = []
    for (const button of [open, close, copy, navigate]) {
      await expectReadable(button)
      await button.hover()
      surfaces.push(
        await button.evaluate((element) => {
          const { width, height } = element.getBoundingClientRect()
          const style = getComputedStyle(element)
          return { width, height, background: style.backgroundColor, border: style.borderColor }
        }),
      )
    }
    expect(surfaces[0]).toMatchObject({ width: 44, height: 44 })
    for (const surface of surfaces.slice(1)) expect(surface).toEqual(surfaces[0])
    await page.mouse.move(1, 1)
    const heading = panel.getByRole('heading', { name: setup.panel })
    const centers = await Promise.all(
      [heading, open].map((part) =>
        part.evaluate((element) => {
          const box = element.getBoundingClientRect()
          return box.top + box.height / 2
        }),
      ),
    )
    expect(Math.abs(centers[1] - centers[0])).toBeLessThan(2)
    await open.focus()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Shift+Tab')
    await expect(open).toBeFocused()
    await page.clock.fastForward(700)
    await expect(page.getByRole('tooltip')).toContainText(setup.destination)
    const longMessage = panel.getByRole('listitem').filter({ hasText: 'Long example.' })
    await expect(longMessage.getByRole('button')).toHaveAttribute('aria-expanded', 'false')
    const paired = panel.getByRole('listitem').filter({ hasText: 'List files' })
    await expect(paired).toHaveCount(1)
    await expect(paired).toHaveAttribute('data-transcript-entry', transcriptCall.id)
    await expect(paired).toHaveAttribute('data-transcript-result', transcriptResult.id)
    await expect(panel.locator(`[data-transcript-entry="${transcriptResult.id}"]`)).toHaveCount(0)
    const pairId = panel.getByText(transcriptCall.pair_id, { exact: true })
    await expect(pairId).toHaveCount(0)
    const details = paired.getByRole('button', { name: setup.output, exact: true })
    await expect(details).toBeVisible()
    await expect(paired.locator('[data-dimension="transcript-result"]')).toHaveAttribute(
      'data-state',
      'ok',
    )
    const arrow = await settledBox(details.locator('svg'))
    const text = await settledBox(details.getByText(setup.output, { exact: true }))
    expect(arrow.x).toBeGreaterThanOrEqual(text.x + text.width)
    expect(calls.filter((query) => query.has('detail'))).toHaveLength(0)
    const reveal = paired.getByRole('button').filter({ hasNotText: setup.output })
    await expect(reveal).toHaveAttribute('aria-expanded', 'false')
    const closedHeight = await paired.evaluate((item) => item.clientHeight)
    await reveal.press('Enter')
    await expect(reveal).toHaveAttribute('aria-expanded', 'true')
    await expect(paired.getByText(toolName, { exact: true })).toBeVisible()
    expect(await paired.evaluate((item) => item.clientHeight)).toBeGreaterThan(closedHeight)
    await reveal.press('Space')
    expect(calls.filter((query) => query.has('detail'))).toHaveLength(0)
    await page.clock.fastForward(3100)
    const finalEntry = panel.getByRole('listitem').filter({ hasText: 'Final fictional message' })
    await expectReadable(finalEntry)
    await expect(panel.getByRole('listitem')).toHaveCount(31)
    await details.click()
    await expect(pairId).toHaveCount(1)
    await expect(paired.locator('.transcript-call-meta code')).toHaveText(transcriptResult.pair_id)
    await expect(paired.locator('.transcript-call-meta time')).toHaveAttribute(
      'datetime',
      transcriptCall.at,
    )
    const log = paired.getByRole('region', { name: setup.output, exact: true })
    await expect(log).toBeVisible()
    await expect(log).toHaveText(sampleOutput)
    await expect(log.locator('img')).toHaveCount(0)
    expect(await log.evaluate((box) => box.clientHeight)).toBeLessThan(450)
    expect(await log.evaluate((box) => box.scrollWidth - box.clientWidth)).toBeLessThanOrEqual(1)
    await page.keyboard.press('Tab')
    await expect(log).toBeFocused()
    await page.keyboard.press('End')
    await expect.poll(() => log.evaluate((box) => box.scrollTop)).toBeGreaterThan(0)
    expect(calls.filter((query) => query.get('detail') === 'sample-output')).toHaveLength(1)
    const feed = panel.getByRole('region', { name: setup.feed, exact: true })
    expect(await feed.evaluate((box) => box.scrollWidth - box.clientWidth)).toBeLessThanOrEqual(1)
    expect(calls.filter((query) => query.has('before'))).toHaveLength(0)
    await feed.click({ position: { x: 4, y: 10 } })
    await page.keyboard.press('Home')
    await expect(panel.getByText('Fictional earlier page')).toBeAttached()
    await expect.poll(() => feed.evaluate((box) => box.scrollTop)).toBeGreaterThan(0)
    expect(calls.filter((query) => query.get('before') === 'preceding')).toHaveLength(1)
    await panel.getByRole('button', { name: setup.child }).click()
    await expect(panel.locator('strong', { hasText: 'Fictional child response' })).toBeVisible()
    await expect(panel.locator('code', { hasText: 'code' })).toBeVisible()
    await panel.getByRole('button', { name: setup.parent }).click()
    await expect(panel.getByRole('button', { name: setup.child })).toBeFocused()
    await expect(panel.getByText('Fictional earlier page')).toBeAttached()
    const link = panel.getByRole('link', { name: /Inspect card/ })
    await expect(link).toHaveAttribute('href', `/open/${workItemRef.reference}`)
    const popups: Page[] = []
    page.on('popup', (popup) => popups.push(popup))
    await link.press('Enter')
    await expect(panel).toBeVisible()
    // While its title loads the card also has the reference as its accessible name.
    // Follow the pane that stays named by that reference through loading and close.
    const adjacent = panel
      .getByRole('region', { name: workItemRef.reference, exact: true })
      .and(panel.locator('[data-overlay-pane]'))
    await expect(adjacent).toBeVisible()
    await expect(adjacent.getByRole('tab', { name: setup.agents })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(adjacent).toBeHidden()
    await expect(link).toBeFocused()
    await expectReadable(finalEntry)
    await expect(log).toHaveText(sampleOutput)
    expect(await log.evaluate((box) => box.scrollTop)).toBeGreaterThan(0)
    expect(calls.filter((query) => query.get('detail') === 'sample-output')).toHaveLength(1)
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    await expect(page.locator('.drawer .card-holder button.open-action')).toBeVisible()
    expect(popups).toHaveLength(0)
    expect(await openedLinks(page)).toEqual([])
  })
}

for (const setup of conversations) {
  for (const width of [1920, 1280, 760, 390]) {
    test(`87 loaded subagents share space with the conversation in ${setup.locale} at ${width}`, async ({
      page,
    }, info) => {
      await openCard(page, { ...setup, width })
      await page.setViewportSize({ width, height: 911 })
      const calls = await transcriptFixture(page, false, 87)
      await page.getByRole('tab', { name: setup.agents }).click()
      await page
        .locator('.drawer .agents')
        .getByRole('button', { name: setup.read })
        .first()
        .click()
      const panel = page.getByRole('dialog', { name: setup.panel })
      const feed = panel.getByRole('region', { name: setup.feed, exact: true })
      const children = panel.locator('.transcript-children')
      const toggle = children.getByRole('button', { name: /\(87\)/u })
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await toggle.press('Space')
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      const full = await settledBox(feed)
      await toggle.press('Enter')
      const list = children.getByRole('navigation')
      await expect(list.getByRole('button')).toHaveCount(87)
      const reduced = await settledBox(feed)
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
      const id = last.locator('.child-id')
      expect(await id.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(
        1,
      )
      await last.focus()
      await last.press('Enter')
      await expect(panel.getByText('Fictional child response')).toBeVisible()
      expect(calls.some((query) => query.get('agent_id') === 'sample-child-87')).toBe(true)
      await panel.getByRole('button', { name: setup.parent }).click()
      await expect(last).toBeFocused()
      await toggle.press('Space')
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await expect(list).toBeHidden()
    })
  }
}
