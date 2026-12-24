import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { shot } from './boardPage.ts'
import { ratioOf } from './contrast.ts'
import { openFirstConversation } from './conversationReading.ts'
import { settledBox } from './editorPage.ts'
import { openCard } from './openSessionPage.ts'
import { copiedTexts } from './pageClipboard.ts'
import { transcriptFixture } from './sessionTranscriptFixture.ts'
import { test } from './test.ts'

const inputs = {
  shell: `printf "%s" "<img src=x>" | grep --fixed-strings "label"\n${'x'.repeat(580)}`,
  windows: "Get-Item -Path 'a''b <tag>' `\r\n | Format-List -Property Name",
  output: 'echo "Output stays plain" | grep --color',
}
const messages = Array.from({ length: 34 }, (_, index) => ({
  id: `plain-${String(index)}`,
  kind: 'assistant',
  text: `Previous note ${String(index)}`,
}))
const pair = '3'.repeat(24)
const tools = [
  {
    id: 'shell',
    kind: 'tool',
    name: 'Bash',
    text: 'Inspect labels',
    detail_token: 'shell',
    pair_id: pair,
  },
  {
    id: 'result',
    kind: 'result',
    name: 'Bash',
    status: 'ok',
    detail_token: 'output',
    pair_id: pair,
  },
  {
    id: 'windows',
    kind: 'tool',
    name: 'PowerShell',
    text: 'Review the folder',
    detail_token: 'windows',
  },
  { id: 'answer', kind: 'assistant', text: 'The export is ready.' },
]

async function serve(page: Page, width: number, history = messages) {
  await openCard(page, { locale: 'en', width })
  await page.setViewportSize({ width, height: 885 })
  await transcriptFixture(page)
  const details: string[] = []
  await page.route('**/api/session-transcript?*', async (route) => {
    const query = new URL(route.request().url()).searchParams
    if (query.has('progress') || query.has('replies')) return route.fallback()
    const token = query.get('detail')
    if (token) {
      details.push(token)
      return route.fulfill({
        json: { text: inputs[token as keyof typeof inputs], truncated: false },
      })
    }
    return route.fulfill({
      json: {
        state: 'ready',
        entries: [...history, ...tools],
        before: null,
        after: 'tail',
        live: false,
        skipped: 0,
      },
    })
  })
  const panel = await openFirstConversation(page)
  await expect(panel.getByText('The export is ready.')).toBeInViewport()
  return { panel, details }
}

test('a change of width follows the last entry or keeps the entry being read', async ({ page }) => {
  const history = messages.map((entry) => ({
    ...entry,
    text:
      entry.text + ' from the inspection of the sample export and its supporting tables.'.repeat(2),
  }))
  const { panel } = await serve(page, 1646, history)
  const feed = panel.getByRole('region', { name: 'Conversation', exact: true })
  const jump = panel.getByRole('button', { name: 'Go to latest' })
  const gap = () => feed.evaluate((box) => box.scrollHeight - box.clientHeight - box.scrollTop)
  const { width } = await settledBox(feed)
  // The card already stands beside the conversation. Give the left pane more room.
  await page.getByRole('separator', { name: /Left pane width/u }).press('ArrowRight')
  await expect
    .poll(() => feed.evaluate((box) => box.getBoundingClientRect().width))
    .toBeLessThan(width)
  await settledBox(feed)
  await expect.poll(gap).toBeLessThan(2)
  await expect(jump).toHaveCount(0)
  const reading = feed.locator('[data-transcript-entry="plain-15"]')
  await feed.focus()
  await reading.evaluate((row) => row.scrollIntoView({ block: 'start' }))
  await expect(jump).toBeInViewport()
  const offset = async () => {
    const [row, box] = await Promise.all([settledBox(reading), settledBox(feed)])
    return row.y - box.y
  }
  const start = await offset()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(async () => Math.abs((await offset()) - start)).toBeLessThan(2)
  await expect(jump).toBeInViewport()
  await jump.click()
  await expect.poll(gap).toBeLessThan(2)
  await expect(feed).toBeFocused()
  await page.keyboard.press('PageUp')
  await expect(jump).toBeInViewport()
  await expect.poll(gap).toBeGreaterThan(100)
})

for (const width of [390, 1646]) {
  test(`closed transcript keeps commands private and returns to the end at ${width}px`, async ({
    page,
  }, info) => {
    const { panel, details } = await serve(page, width)
    const feed = panel.getByRole('region', { name: 'Conversation', exact: true })
    const jump = panel.getByRole('button', { name: 'Go to latest' })
    await expect(jump).toHaveCount(0)
    await feed.press('Home')
    await expect(jump).toBeInViewport()
    await jump.press('Enter')
    await expect(jump).toHaveCount(0)
    await expect(feed).toBeFocused()
    await expect(panel.getByText('The export is ready.')).toBeInViewport()
    await settledBox(feed)
    expect(
      await feed.evaluate((box) => box.scrollHeight - box.clientHeight - box.scrollTop),
    ).toBeLessThan(2)
    await page.keyboard.press('Home')
    await expect(panel.getByText('Previous note 0', { exact: true })).toBeInViewport()
    await jump.click()
    await expect(jump).toHaveCount(0)
    expect(details).toEqual([])
    // Two commands made together stand behind one line.
    await panel.getByRole('button', { name: '2 commands' }).click()
    await panel.getByRole('button', { name: /Inspect labels/u }).click()
    const input = panel.getByRole('region', { name: 'Tool input', exact: true })
    const output = panel.getByRole('region', { name: 'Tool output', exact: true })
    // The prompt stands before a shell's command and is not copied with it.
    await expect(input).toHaveText(`$ ${inputs.shell}`)
    await expect(output).toHaveText(inputs.output)
    expect(await input.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(
      1,
    )
    await expect(input.locator('img')).toHaveCount(0)
    await expect(output.locator('[data-syntax]')).toHaveCount(0)
    const colours = await input.evaluate((node) => {
      const colour = (kind: string) => {
        const part = node.querySelector(`[data-syntax="${kind}"]`)
        if (!part) throw new Error(`Missing syntax: ${kind}`)
        return getComputedStyle(part).color
      }
      return {
        colours: ['option', 'string', 'operator'].map((kind) => colour(kind)),
        ground: getComputedStyle(node).backgroundColor,
      }
    })
    expect(new Set(colours.colours).size).toBe(3)
    for (const ink of colours.colours)
      expect(ratioOf(ink, colours.ground)).toBeGreaterThanOrEqual(4.5)
    await input.scrollIntoViewIfNeeded()
    await page.screenshot(shot(info, `commands-${width}.png`))
    await panel.getByRole('button', { name: 'Copy tool input' }).click()
    await panel.getByRole('button', { name: 'Copy tool output' }).click()
    await panel.getByRole('button', { name: /Inspect labels/u }).click()
    await panel.getByRole('button', { name: /Review the folder/u }).click()
    await expect(input).toHaveText(`$ ${inputs.windows}`)
    await panel.getByRole('button', { name: 'Copy tool input' }).click()
    expect(await copiedTexts(page)).toEqual([inputs.shell, inputs.output, inputs.windows])
    expect(details.toSorted()).toEqual(['output', 'shell', 'windows'])
    await page.emulateMedia({ forcedColors: 'active' })
    await expect(input.locator('[data-syntax="option"]').first()).toHaveCSS(
      'text-decoration-line',
      'underline',
    )
    await expect(input.locator('[data-syntax="string"]').first()).toHaveCSS('font-style', 'italic')
    await expect(input.locator('[data-syntax="operator"]').first()).toHaveCSS('font-weight', '600')
  })
}

test('two agents and an unnamed one below them keep their exact ancestry and return focus', async ({
  page,
}, info) => {
  await openCard(page, { locale: 'en', width: 1646 })
  await page.setViewportSize({ width: 1646, height: 885 })
  await transcriptFixture(page)
  const reads: URLSearchParams[] = []
  await page.route('**/api/session-transcript?*', async (route) => {
    const params = new URL(route.request().url()).searchParams
    if (params.has('replies')) return route.fallback()
    reads.push(params)
    const root = params.get('session_id')
    const agent = params.get('agent_id')
    if (params.has('progress'))
      return route.fulfill({
        json: {
          state: 'ready',
          tools: [
            { name: 'Search', description: agent === 'one' ? 'Check labels' : 'Check colours' },
          ],
        },
      })
    const branch = (id: string, label: string) => ({
      target: {
        client: 'claude',
        session_id: agent ?? root,
        agent_id: id,
        ...(agent ? { via: root } : {}),
      },
      label,
      last_activity_at: null,
      ended_at: null,
    })
    const branches = {
      '': [branch('one', 'Review labels'), branch('two', 'Review colours')],
      'one': [branch('nested', '')],
    }[agent ?? '']
    return route.fulfill({
      json: {
        state: 'ready',
        entries: [
          ...messages,
          ...(branches ?? []).map(({ target }) => ({
            kind: 'subagent',
            id: target.agent_id,
            child: target,
          })),
          {
            id: 'answer',
            kind: 'assistant',
            text: agent === 'nested' ? 'Nested review complete.' : 'Nothing has changed.',
          },
        ],
        children: branches ?? [],
        before: null,
        after: 'last',
        live: !agent,
        skipped: 0,
      },
    })
  })
  const panel = await openFirstConversation(page)
  await expect(panel.locator('[data-transcript-entry="one"]')).toContainText('Review labels')
  await expect(panel.locator('[data-transcript-entry="two"]')).toContainText('Review colours')
  const agents = panel.getByRole('button', { name: 'Agents: 2, running: 2' })
  await agents.click()
  const pane = panel.getByRole('region', { name: 'Agents', exact: true })
  const running = pane.getByRole('region', { name: 'Running · 2' })
  const first = running.getByRole('button', { name: /Review labels/u })
  await expect(first).toContainText('Check labels')
  await expect(running.getByRole('button', { name: /Review colours/u })).toContainText(
    'Check colours',
  )
  const root = reads.find((query) => !query.has('progress'))?.get('session_id')
  await first.press('Enter')
  const title = pane.getByRole('heading')
  await expect(title).toHaveText('Review labels')
  const nested = pane.getByRole('button', { name: /^Open the agent’s conversation/u })
  await nested.press('Enter')
  await expect(pane.getByText('Nested review complete.')).toBeInViewport()
  // Nobody named it, and its id is no name.
  await expect(title).toHaveText('Subagent')
  const requests = reads.filter((query) => query.get('agent_id') === 'nested')
  expect(requests).toHaveLength(1)
  expect(requests[0]?.get('via')).toBe(root)
  expect(requests[0]?.get('session_id')).toBe('one')
  expect(requests[0]?.has('progress')).toBe(false)
  expect(reads.some((query) => query.has('detail'))).toBe(false)
  await page.screenshot(shot(info, 'nested-chat.png'))
  await pane.getByRole('button', { name: 'Back to the agent that launched it' }).click()
  await expect(title).toHaveText('Review labels')
  await expect(nested).toBeFocused()
  await pane.getByRole('button', { name: 'All agents' }).click()
  await expect(first).toBeFocused()
  await pane.getByRole('button', { name: 'Close agents' }).click()
  await expect(agents).toBeFocused()
})
