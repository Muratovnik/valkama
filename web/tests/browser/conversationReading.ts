import { expect } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'

import { shot } from './boardPage.ts'
import { drawnBox } from './edges.ts'

export const conversations = [
  {
    locale: 'en',
    panel: 'Conversation',
    destination: 'Open in VS Code',
    feed: 'Conversation',
    output: 'Tool output',
    child: 'Open the agent’s conversation',
    branches: 'Agents: 2',
    pane: 'Agents',
    finished: 'Finished · 2',
    allAgents: 'All agents',
    closeAgents: 'Close agents',
    agents: 'Agents 3',
    navigate: 'Jump within conversation',
    loaded: 'In loaded entries',
    user: 'Last user message',
    error: 'Last tool error',
    assistant: 'Last assistant message',
    expand: 'Show all',
    collapse: 'Show less',
    back: 'Back to reading position',
  },
  {
    locale: 'ru',
    panel: 'Беседа',
    destination: 'Открыть в VS Code',
    feed: 'Беседа',
    output: 'Вывод инструмента',
    child: 'Открыть беседу агента',
    branches: 'Агенты: 2',
    pane: 'Агенты',
    finished: 'Завершены · 2',
    allAgents: 'Все агенты',
    closeAgents: 'Закрыть агентов',
    agents: /Агент.*3/u,
    navigate: 'Перейти в беседе',
    loaded: 'Среди загруженных записей',
    user: 'Последнее сообщение пользователя',
    error: 'Последняя ошибка инструмента',
    assistant: 'Последний ответ ассистента',
    expand: 'Показать полностью',
    collapse: 'Свернуть',
    back: 'Вернуться к месту чтения',
  },
] as const

/** The first conversation the card's Agents tab names: the parent over the first agents. */
export const firstConversation = (
  page: Page,
  labels: (typeof conversations)[number] = conversations[0],
) =>
  page
    .getByRole('tabpanel', { name: labels.agents })
    .locator('.session-link')
    .getByRole('button')
    .first()

export async function openFirstConversation(
  page: Page,
  labels: (typeof conversations)[number] = conversations[0],
) {
  await page.getByRole('tab', { name: labels.agents }).click()
  await firstConversation(page, labels).click()
  return workspaceConversation(page, labels.panel)
}

/**
 * The reader is the region belonging to a workspace tab, including in a split. The journal
 * inside it is a region of the same name, and only the reader holds a scroller.
 */
export function workspaceConversation(page: Page, name: string) {
  return page
    .locator('[data-workspace-panel]:not([inert])')
    .getByRole('region', { name, exact: true })
    .filter({ has: page.locator('[data-overlay-scroller]') })
}

const firstLetterTop = (part: Locator) =>
  part.evaluate((element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    let letter = walker.nextNode()
    while (letter && !letter.textContent) letter = walker.nextNode()
    if (!letter) throw new Error('Expected command text')
    const range = document.createRange()
    range.setStart(letter, 0)
    range.setEnd(letter, 1)
    return range.getBoundingClientRect().top
  })

const selection = (part: Locator) =>
  part.evaluate((element) => {
    const selected = window.getSelection()
    if (!selected) throw new Error('Selection unavailable')
    selected.selectAllChildren(element)
    const text = selected.toString()
    selected.removeAllRanges()
    return text
  })

const flag = '--include-test-output'
const command = `run  ${flag}  "sample  data"`
const sample = 'sample'.repeat(28)
const label = 'comparison-without-background-processes'
const lines = Array.from({ length: 14 }, (_, index) => `Measurement ${index + 1}: 12 ms.`)
export const measurement = [
  'Measurements with the controls',
  ...lines,
  '',
  `Pass ${flag}.`,
  '',
  `\`${command}\``,
  '',
  '| Check | Result |',
  '| --- | --- |',
  '| Baseline | 15 ms |',
  '| `local-only-comparison-across-all-samples` | 18 ms |',
  `| ${label} | ${sample} |`,
].join('\n')

export async function expectExpandedMeasurement(
  message: Locator,
  surface: Locator,
  info: TestInfo,
  image: string,
) {
  const frame = message.getByRole('region', { name: /Check, Result/u })
  await expect(frame).toHaveAttribute('tabindex', '0')
  expect(
    await frame.evaluate((element) => element.scrollWidth - element.clientWidth),
  ).toBeGreaterThan(0)
  expect(
    await surface.evaluate((element) => element.scrollWidth - element.clientWidth),
  ).toBeLessThanOrEqual(1)
  await expect(frame.getByRole('cell', { name: sample })).toHaveText(sample)
  for (const name of ['Baseline', 'local-only-comparison-across-all-samples', label]) {
    const cell = frame.getByRole('cell', { name, exact: true })
    const box = await drawnBox(cell)
    const line = await cell.evaluate((element) =>
      Number.parseFloat(getComputedStyle(element).lineHeight),
    )
    expect(box.bottom - box.top).toBeLessThanOrEqual(line + 1)
  }
  const words = message.getByText(`Pass ${flag}.`, { exact: true })
  const code = message.getByRole('code').filter({ hasText: flag })
  await code.scrollIntoViewIfNeeded()
  await message.page().screenshot(shot(info, image))
  expect(await selection(words)).toBe(`Pass ${flag}.`)
  expect(await selection(code)).toBe(command)
  for (const part of [words, code]) {
    const option = part.getByText(flag, { exact: true })
    const offset = (await firstLetterTop(option)) - (await firstLetterTop(part))
    expect(Math.abs(offset)).toBeLessThanOrEqual(1)
    const line = await option.evaluate((el) => Number.parseFloat(getComputedStyle(el).lineHeight))
    const box = await drawnBox(option)
    expect(box.bottom - box.top).toBeLessThanOrEqual(line + 1)
  }
  // Read the far end of the last cell, after scrolling only the table.
  await frame.evaluate((region) => {
    region.scrollLeft = region.scrollWidth
  })
  const last = frame.getByRole('cell', { name: sample, exact: true })
  await last.scrollIntoViewIfNeeded()
  const edge = await frame.evaluate((region) => region.getBoundingClientRect().right)
  const right = await last.evaluate((cell) => {
    const range = document.createRange()
    range.selectNodeContents(cell)
    return range.getBoundingClientRect().right
  })
  expect(right).toBeLessThanOrEqual(edge + 1)
  return frame
}
