import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { shot } from './boardPage.ts'
import { settledBox } from './editorPage.ts'
import { openCard, openedLinks } from './openSessionPage.ts'
import { workItem, workItemRef } from './planningFixtures.ts'
import { test } from './test.ts'

const toolName = `List files ${'path_'.repeat(36)}`
const sampleOutput = [
  '<img src=x onerror=alert(1)>',
  'x'.repeat(800),
  ...Array.from({ length: 200 }, (_, index) => `Line ${index}`),
].join('\n')

async function transcriptFixture(page: Page, navigation = false, childCount = 1) {
  const calls: URLSearchParams[] = []
  await page.route('**/api/modules/planning/search?*', (route) =>
    route.fulfill({
      json: {
        interface_version: 'valkama-planning-search',
        query: workItemRef.reference,
        limit: 50,
        has_more: false,
        coverage: [{ space_ref: workItemRef.space_ref, status: 'searched', reason: null }],
        items: [
          {
            target: { ...workItemRef, writable: true },
            item: {
              work_item_id: workItem.work_item_id,
              planning_space_id: workItem.planning_space_id,
              reference: workItemRef.reference,
              title: workItem.title,
              state: { name: 'Dev', category: 'active', is_terminal: false },
              open: true,
              container_state: null,
              claim_ref: '',
            },
          },
        ],
      },
    }),
  )
  await page.route('**/api/session-transcript?**', async (route) => {
    const params = new URL(route.request().url()).searchParams
    calls.push(params)
    const call = {
      id: 'call',
      kind: 'tool',
      name: toolName,
      detail_token: 'sample-input',
      pair_id: 'a'.repeat(24),
    }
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
      text: index === 0 ? 'Long example. '.repeat(180) : `Fictional message ${index}`,
    }))
    const children = Array.from({ length: childCount }, (_, index) => ({
      ...child,
      id: `child-${index}`,
      name: `Review ${index + 1}`,
      child: { ...child.child, agent_id: `sample-child-${index + 1}` },
    }))
    let entries: object[] = [...messages, call, result, ...children]
    if (navigation) {
      entries = [
        { id: 'question', kind: 'user', text: 'Which check failed?' },
        { id: 'old', kind: 'result', status: 'error', name: 'Previous error' },
        { ...result, id: 'failed', status: 'error', name: 'Check the title' },
        ...messages.map((item) => ({ ...item, kind: 'assistant' })),
        call,
        result,
        child,
      ]
    }
    if (params.get('agent_id'))
      entries = [
        ...(navigation ? [{ id: 'check', kind: 'user', text: 'Which files changed?' }] : []),
        { id: 'review', kind: 'assistant', text: '**Fictional child response** with `code`.' },
      ]
    else if (params.has('before'))
      entries = [{ id: 'earlier', kind: 'user', text: 'Fictional earlier page' }]
    else if (params.get('after') === 'following')
      entries = [{ id: 'next', kind: 'assistant', text: 'New fictional message' }]
    else if (params.get('after') === 'more')
      entries = [
        {
          id: 'last',
          kind: 'assistant',
          text: `Final fictional message [Inspect card](http://127.0.0.1:8642/open/${workItemRef.reference})`,
        },
      ]
    await route.fulfill({
      json: params.has('detail')
        ? { text: sampleOutput, truncated: false }
        : {
            state: 'ready',
            entries,
            before: params.has('before') || params.has('agent_id') ? null : 'preceding',
            after: params.get('after') === 'following' ? 'more' : 'following',
            live: !navigation && !params.has('agent_id') && !params.has('after'),
            has_newer: params.get('after') === 'following',
            skipped: 0,
          },
    })
  })
  return calls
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
    parent: 'Back to parent conversation',
    agents: 'Agents 3',
    navigate: 'Jump within conversation',
    loaded: 'In loaded entries',
    user: 'Last user message',
    error: 'Last tool error',
    assistant: 'Last assistant message',
    back: 'Back to reading position',
  },
  {
    locale: 'ru' as const,
    read: /Читать переписку ·/,
    panel: 'Переписка сессии',
    destination: 'Открыть в VS Code',
    feed: 'Разговор',
    output: 'Вывод инструмента',
    child: 'Читать переписку субагента',
    parent: 'К разговору родительской сессии',
    agents: /Агент.*3/u,
    navigate: 'Перейти в переписке',
    loaded: 'Среди загруженных записей',
    user: 'Последнее сообщение пользователя',
    error: 'Последняя ошибка инструмента',
    assistant: 'Последний ответ ассистента',
    back: 'Вернуться к месту чтения',
  },
]

for (const setup of conversations) {
  const width = setup.locale === 'ru' ? 390 : 1280

  test(`jump to a loaded message or failed tool and back across a prepend at ${width}`, async ({
    page,
  }, info) => {
    await openCard(page, { ...setup, width })
    await page.setViewportSize({ width, height: width === 390 ? 844 : 720 })
    const calls = await transcriptFixture(page, true)
    await page.getByRole('tab', { name: setup.agents }).click()
    await page.locator('.drawer .agents').getByRole('button', { name: setup.read }).first().click()
    const panel = page.getByRole('dialog', { name: setup.panel })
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
    await expect(row('Which check failed?')).toBeInViewport()
    await trigger.click()
    await item(setup.error).click()
    await expect(row('Check the title')).toBeFocused()
    await expect(row('Check the title')).toBeInViewport()
    expect(calls.filter((query) => query.has('detail'))).toHaveLength(0)
    await trigger.click()
    await item(setup.assistant).click()
    await expect(row('Fictional message 26')).toBeFocused()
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
    await expect(entry).toHaveText('')
    await entry.click()
    const panel = page.getByRole('dialog', { name: setup.panel })
    const viewport = page.viewportSize()
    const dialogBox = await panel.boundingBox()
    expect(dialogBox?.width).toBeGreaterThan(Math.min(setup.width * 0.9, 800))
    expect(dialogBox?.height).toBeGreaterThan((viewport?.height ?? 0) * 0.8)
    await expect(panel.getByRole('listitem')).toHaveCount(30)
    const navigate = panel.getByRole('button', { name: setup.navigate })
    await navigate.click()
    await expect(page.getByRole('menuitem', { name: setup.error })).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(navigate).toBeFocused()
    const open = panel.getByRole('button', { name: setup.destination, exact: true })
    await expect(open).toHaveText('')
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
    await expect(longMessage.getByRole('button')).toHaveCount(0)
    await expect(longMessage.locator('.transcript-text')).toHaveText('Long example. '.repeat(180))
    const paired = panel.getByRole('listitem').filter({ hasText: 'List files' })
    await expect(paired).toHaveCount(1)
    await expect(panel.getByRole('listitem').filter({ hasText: '#aaaaaaaa' })).toHaveCount(2)
    const reveal = paired.getByRole('button')
    await expect(reveal.getByText(toolName, { exact: true })).toBeVisible()
    await expect(reveal.locator('[data-dimension="transcript-result"]')).toHaveAttribute(
      'data-state',
      'ok',
    )
    const arrow = await settledBox(reveal.locator('svg'))
    const text = await settledBox(reveal.locator('.transcript-speaker'))
    expect(arrow.x).toBeGreaterThanOrEqual(text.x + text.width)
    expect(calls.filter((query) => query.has('detail'))).toHaveLength(0)
    await expect(reveal).toHaveAttribute('aria-expanded', 'false')
    const closedHeight = await paired.evaluate((item) => item.clientHeight)
    await reveal.press('Enter')
    await expect(reveal).toHaveAttribute('aria-expanded', 'true')
    await expect(paired.getByRole('region')).toHaveText(sampleOutput)
    expect(await paired.evaluate((item) => item.clientHeight)).toBeGreaterThan(closedHeight)
    await reveal.press('Space')
    await expect(paired.getByRole('region')).toHaveCount(0)
    expect(calls.filter((query) => query.get('detail') === 'sample-input')).toHaveLength(1)
    await page.clock.fastForward(3100)
    await expect(panel.getByText('Final fictional message')).toBeVisible()
    await expect(panel.getByRole('listitem')).toHaveCount(32)
    await panel.getByRole('button', { name: setup.output }).click()
    const log = panel.getByRole('region', { name: setup.output, exact: true })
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
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      const full = await settledBox(feed)
      await toggle.press('Enter')
      await expect(children.getByRole('listitem')).toHaveCount(87)
      const list = children.getByRole('list')
      const reduced = await settledBox(feed)
      const below = await settledBox(children)
      expect(reduced.y + reduced.height).toBeLessThanOrEqual(below.y + 1)
      expect(reduced.height).toBeGreaterThan(full.height / 2)
      expect(reduced.height).toBeLessThan(full.height)
      expect(await list.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true)
      expect(
        await panel.evaluate((node) => node.scrollWidth - node.clientWidth),
      ).toBeLessThanOrEqual(1)
      await page.screenshot(shot(info, `children-${setup.locale}-${width}.png`))
      const last = children.getByRole('button', { name: /Review 87 · sample-child-87/u })
      const id = last.locator('.child-id')
      expect(await id.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(
        1,
      )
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
