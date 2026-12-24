import { expect } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'

import { shot } from './boardPage.ts'
import { alignmentGaps, measure } from './cardHeadPage.ts'
import { drawnBox } from './edges.ts'

/** A tool's result sign stands beside the first line of its name, even when the name opens. */
export async function expectCallHeading(page: Page, entry: string, name: string) {
  const at = {
    root: `[data-transcript-entry="${entry}"]`,
    texts: { name: '[data-transcript-call]' },
    marks: { sign: '[data-dimension="transcript-result"]' },
  }
  const measured = await measure(page, at)
  expect(measured.texts.name?.text).toBe(name)
  const [offset] = alignmentGaps(measured, [['sign', 'name']])
  expect(offset.gap, offset.label).toBeLessThanOrEqual(offset.room)
}

export const conversations = [
  {
    locale: 'en',
    panel: 'Session transcript',
    destination: 'Open in VS Code',
    feed: 'Conversation',
    output: 'Tool output',
    child: 'Read subagent transcript',
    children: 'Agents (2)',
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
    locale: 'ru',
    panel: 'Переписка сессии',
    destination: 'Открыть в VS Code',
    feed: 'Разговор',
    output: 'Вывод инструмента',
    child: 'Читать переписку субагента',
    children: 'Агенты (2)',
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

/** The reader is the region belonging to a workspace tab, including in a split. */
export function workspaceConversation(page: Page, name: string) {
  return page
    .locator('[data-workspace-panel]:not([inert])')
    .getByRole('region', { name, exact: true })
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
