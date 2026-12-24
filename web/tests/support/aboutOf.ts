import { flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { expect } from 'vitest'

/** Text as a reader sees it: one space for any run of them. */
export const words = (text: string) => text.replaceAll(/\s+/gu, ' ').trim()

/** What the «ⓘ» of the section on show says, a line each, once pressed. */
export async function aboutOf(page: VueWrapper) {
  const presses = page.findAll('.analytics-panel .level-about .info-tip-trigger')
  expect(presses).toHaveLength(1)
  await presses[0]?.trigger('click')
  await flushPromises()
  const tips = document.querySelectorAll('[role="tooltip"]')
  expect(tips).toHaveLength(1)
  return [...(tips[0]?.querySelectorAll('p') ?? [])].map((line) => words(line.textContent ?? ''))
}
