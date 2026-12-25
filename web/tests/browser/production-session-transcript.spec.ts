import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { liveFrame, liveSession } from '../support/liveFrame.ts'
import { shot } from './boardPage.ts'
import {
  conversations,
  expectExpandedMeasurement,
  firstConversation,
  openFirstConversation,
  workspaceConversation,
} from './conversationReading.ts'
import { settledBox } from './editorPage.ts'
import { installLiveStreams } from './liveWorkPage.ts'
import { IN_VSCODE } from './openSessionFixtures.ts'
import { nameIn, openCard, openedLinks } from './openSessionPage.ts'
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
import { currentWorkspaceTab } from './workspacePage.ts'

async function expectReadable(entry: Locator) {
  await expect(entry).toBeInViewport({ ratio: 0.99 })
  const clear = await entry.evaluate((element) => {
    const { left, top, width } = element.getBoundingClientRect()
    return element.contains(document.elementFromPoint(left + width / 2, top + 2))
  })
  expect(clear).toBe(true)
}

test('a short conversation keeps the active turn by the last entry and reports gaps separately', async ({
  page,
}) => {
  await openCard(page, { locale: 'en', width: 1280 })
  await shortConversation(page)
  // Its streams stand in for the backend's own, so they are put in after it and the page read anew.
  const stream = await installLiveStreams(page)
  await page.reload()
  await stream.live(liveFrame([], [liveSession(IN_VSCODE, { state: 'working' })]))
  const panel = await openFirstConversation(page)
  const last = panel.getByRole('listitem').filter({ hasText: 'Checking the report' })
  const active = panel.getByRole('status').filter({ hasText: 'Working on the request' })
  const gap = panel.getByRole('note').filter({ hasText: '1 entry is not shown' })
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
  test(`picks an agent in the pane and returns to the same line in ${setup.locale} at ${setup.width}`, async ({
    page,
  }, info) => {
    await openCard(page, setup)
    await page.setViewportSize({ width: setup.width, height: 844 })
    const calls = await transcriptFixture(page, true)
    await page.getByRole('tab', { name: setup.agents }).click()
    await expect(page.getByText('Check the menu labels').first()).toBeInViewport()
    await page.screenshot(shot(info, `tools-${setup.locale}-${setup.width}.png`))
    await firstConversation(page, setup).click()
    const panel = workspaceConversation(page, setup.panel)
    await expect(page.getByRole('dialog', { name: setup.panel })).toHaveCount(0)
    const line = panel.getByText('Fictional message 12', { exact: true })
    await line.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    const before = await settledBox(line)
    const agents = panel.getByRole('button', { name: setup.branches, exact: true })
    await expect(agents).toHaveAttribute('aria-expanded', 'false')
    const previews = () => calls.filter((query) => query.has('progress'))
    const beforeOpening = previews().length
    await agents.press('Enter')
    const pane = panel.getByRole('region', { name: setup.pane, exact: true })
    const choices = pane.getByRole('region', { name: setup.finished }).getByRole('button')
    // The agent heard from last leads, and a finished one is asked for nothing.
    await expect(choices).toContainText(['Review menu', 'Review labels'])
    expect(previews()).toHaveLength(beforeOpening)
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
    const chosen = choices.filter({ hasText: 'Review labels' })
    await chosen.press('Enter')
    await expect(pane.getByText('All labels reviewed')).toBeInViewport()
    await expect(pane.getByRole('heading', { name: 'Review labels' })).toBeInViewport()
    await expect(currentWorkspaceTab(page)).toContainText('Review notes')
    const childReads = calls.filter((query) => query.has('agent_id') && !query.has('progress'))
    expect(childReads.map((query) => query.get('agent_id'))).toEqual(['another-child'])
    await pane.getByRole('button', { name: setup.allAgents }).click()
    await expect(chosen).toBeFocused()
    await pane.getByRole('button', { name: setup.closeAgents }).click()
    await expect(pane).toHaveCount(0)
    await expect(agents).toBeFocused()
    await expect(line).toBeInViewport()
    const after = await settledBox(line)
    expect(Math.abs(after.y - before.y)).toBeLessThan(2)
  })
}

test('slow scrolling holds the first readable message while earlier text settles', async ({
  page,
}) => {
  await openCard(page, { locale: 'en', width: 1024 })
  await transcriptFixture(page, true)
  let release!: () => void
  const waiting = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route('**/api/session-transcript?*', async (route) => {
    if (!new URL(route.request().url()).searchParams.has('before')) return route.fallback()
    await waiting
    return route.fulfill({
      json: {
        state: 'ready',
        before: null,
        after: 'old',
        entries: [{ id: 'early', kind: 'assistant', text: 'Earlier message. '.repeat(350) }],
        live: false,
        skipped: 0,
      },
    })
  })
  // The page before is asked for while its room above is still short, and is held here.
  const pending = page.waitForRequest(
    (request) => new URL(request.url()).searchParams.get('before') === 'preceding',
  )
  const panel = await openFirstConversation(page)
  await pending
  const feed = panel.getByRole('region', { name: 'Messages', exact: true })
  const anchor = feed.getByText('Which check failed?', { exact: true })
  const offset = async () => {
    const [row, box] = await Promise.all([settledBox(anchor), settledBox(feed)])
    return row.y - box.y
  }
  await feed.evaluate((el) => {
    el.scrollTop = 110
  })
  await settledBox(feed)
  await feed.evaluate((el) => el.scrollBy(0, -80))
  const before = await offset()
  await expect(anchor).toBeInViewport()
  release()
  await expect(feed.getByText(/Earlier message/u)).toBeAttached()
  expect(Math.abs((await offset()) - before)).toBeLessThan(2)
  await expect(anchor).toBeInViewport()
})

for (const setup of conversations) {
  const width = setup.locale === 'ru' ? 390 : 1280

  const openTranscript = async (page: Page) => {
    await openCard(page, { ...setup, width })
    await page.setViewportSize({ width, height: width === 390 ? 844 : 720 })
    const calls = await transcriptFixture(page, true)
    return { calls, panel: await openFirstConversation(page, setup) }
  }

  test(`keeps the assistant's table and exact command readable after expansion at ${width}`, async ({
    page,
  }, info) => {
    const { panel } = await openTranscript(page)
    const answer = panel.getByRole('listitem').filter({ hasText: 'Long example.' })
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
    await expect(item(setup.error)).toBeInViewport()
    // A place that is not there has no entry.
    await expect(item(setup.back)).toHaveCount(0)
    await page.screenshot(shot(info, `jumps-${width}.png`))
    await item(setup.user).press('Enter')
    await expect(row('Fictional earlier page')).toBeAttached()
    await expect(row('Which check failed?')).toBeFocused()
    await expectReadable(row('Which check failed?'))
    await trigger.click()
    await item(setup.error).click()
    // The failed call is folded with the one before it: the way leads to their line, which counts it.
    const run = panel.locator('[data-transcript-group]').filter({ hasText: 'Check the title' })
    await expect(run).toBeFocused()
    await expectReadable(run)
    expect(calls.filter((query) => query.has('detail'))).toHaveLength(0)
    await trigger.click()
    await item(setup.assistant).click()
    const answer = row('Fictional message 26')
    await expect(answer).toBeFocused()
    await expectReadable(answer.getByText('Fictional message 26', { exact: true }))
    const timestamp = answer.getByRole('time')
    // The time of a note on the way comes up with the pointer.
    await answer.hover()
    await expect(timestamp).toHaveAttribute('datetime', '2026-07-14T08:30:01Z')
    await expectReadable(timestamp)
    await tail.click()
    const pane = panel.getByRole('region', { name: setup.pane, exact: true })
    await expect(pane.getByText('Fictional child response')).toBeVisible()
    // The agent's conversation has places of its own.
    await pane.getByRole('button', { name: setup.navigate }).click()
    await expect(item(setup.user)).toBeVisible()
    await expect(item(setup.error)).toHaveCount(0)
    await expect(item(setup.back)).toHaveCount(0)
    await item(setup.user).click()
    await expect(row('Which files changed?')).toBeFocused()
    await pane.getByRole('button', { name: setup.closeAgents }).click()
    await expect.poll(distance).toBeGreaterThan(100)
    await trigger.press('Enter')
    await item(setup.back).press('Enter')
    await expect.poll(distance).toBeLessThan(2)
    await trigger.click()
    await expect(item(setup.user)).toBeVisible()
    await expect(item(setup.back)).toHaveCount(0)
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
    const entry = firstConversation(page, setup)
    await entry.click()
    const panel = workspaceConversation(page, setup.panel)
    const tabs = page.locator('[data-workspace-tabs]')
    const reader = tabs.getByRole('tab', { name: /Review notes/u })
    await expect(reader).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('dialog', { name: setup.panel })).toHaveCount(0)
    // The conversation takes focus, so that the keys that scroll read it at once.
    await expect(panel.locator('[data-conversation-feed]')).toBeFocused()
    const area = await settledBox(page.locator('[data-workspace-panes]'))
    const reading = await settledBox(panel)
    expect(reading.width).toBeGreaterThanOrEqual(Math.min(area.width * 0.9, 360))
    expect(reading.height).toBeGreaterThan(area.height * 0.9)
    await expect(panel.getByRole('listitem')).toHaveCount(29)
    const navigate = panel.getByRole('button', { name: setup.navigate })
    await navigate.click()
    await expect(page.getByRole('menuitem', { name: setup.user })).toBeVisible()
    await expect(page.getByRole('menuitem', { name: setup.error })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(navigate).toBeFocused()
    const open = panel.getByRole('button', { name: setup.destination, exact: true })
    await expect(open).toHaveText('')
    const close = tabs.getByRole('button', { name: /Review notes/u })
    const copy = panel.locator('.session-copy')
    const surfaces = []
    await expectReadable(close)
    for (const button of [open, copy, navigate]) {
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
    const centers = await Promise.all(
      [copy, open].map((part) =>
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
    const details = paired.getByRole('button', { name: new RegExp(toolName, 'u') })
    await expect(paired.getByRole('button')).toHaveCount(1)
    await expect(details).toBeVisible()
    // A call says its outcome only when it is out of the ordinary.
    await expect(paired.locator('[data-dimension="transcript-result"]')).toHaveCount(0)
    const arrow = await settledBox(details.locator('.disclosure-chevron'))
    const text = await settledBox(details.getByText(toolName, { exact: true }))
    // The call's words start its line, and the mark that opens it stands at the line's end.
    expect(arrow.x).toBeGreaterThanOrEqual(text.x + text.width)
    expect(calls.filter((query) => query.has('detail'))).toHaveLength(0)
    await expect(details).toHaveAttribute('aria-expanded', 'false')
    await page.clock.fastForward(3100)
    const finalEntry = panel.getByRole('listitem').filter({ hasText: 'Final fictional message' })
    await expectReadable(finalEntry)
    await expect(panel.getByRole('listitem')).toHaveCount(31)
    await details.press('Enter')
    await expect(details).toHaveAttribute('aria-expanded', 'true')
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
    const mention = panel.getByRole('button', { name: setup.child })
    await mention.click()
    const pane = panel.getByRole('region', { name: setup.pane, exact: true })
    await expect(pane.locator('strong', { hasText: 'Fictional child response' })).toBeVisible()
    await expect(pane.locator('code', { hasText: 'code' })).toBeVisible()
    await pane.getByRole('button', { name: setup.closeAgents }).click()
    await expect(mention).toBeFocused()
    await expect(panel.getByText('Fictional earlier page')).toBeAttached()
    const link = panel.getByRole('link', { name: /Inspect card/ })
    await expect(link).toHaveAttribute('href', `/open/${workItemRef.reference}`)
    const popups: Page[] = []
    page.on('popup', (popup) => popups.push(popup))
    await link.press('Enter')
    // The link names the very card that led here. Reuse its tab and selection.
    const source = tabs.getByRole('tab', { name: workItemRef.reference })
    await expect(source).toHaveAttribute('aria-selected', 'true')
    await expect(entry).toBeVisible()
    await expect(tabs.getByRole('tab', { name: workItemRef.reference })).toHaveCount(1)
    await reader.click()
    await expect(panel).toBeVisible()
    await expect(link).toBeFocused()
    await expectReadable(finalEntry)
    await expect(log).toHaveText(sampleOutput)
    expect(await log.evaluate((box) => box.scrollTop)).toBeGreaterThan(0)
    expect(calls.filter((query) => query.get('detail') === 'sample-output')).toHaveLength(1)
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    await expect(entry).toBeFocused()
    await expect(nameIn(page.locator('.drawer .card-holder'))).toBeVisible()
    expect(popups).toHaveLength(0)
    expect(await openedLinks(page)).toEqual([])
  })
}
