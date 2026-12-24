/**
 * A list row of a task at work with nobody on it: the state says that it waits, the line under
 * the title says for what, and the list's own find reads those words as it reads the rest.
 */
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { boardItem } from '../fixtures/board.ts'
import { count, current, list, open, stubHighlights } from '../support/listFind.ts'

const task = (number: number, waits: 'merged' | 'question' | null) =>
  boardItem(number, 'dev', { work: { working: waits === null, waits } })

beforeEach(stubHighlights)
afterEach(() => {
  vi.unstubAllGlobals()
})

it('says that a task waits and for what, and finds it by those words', async () => {
  const wrapper = await list('en', [task(2, null), task(5, 'merged'), task(6, 'question')])
  await flushPromises()
  const state = (reference: string) => wrapper.get(`tr:has([data-reference="${reference}"])`).text()
  expect(state('MAIN-2')).toContain('In progress')
  expect(state('MAIN-5')).toContain('Waiting')
  expect(state('MAIN-5')).not.toContain('In progress')
  await open(wrapper, 'Code merged')
  expect(count()).toBe('1 of 1')
  expect(current()).toEqual([{ row: 'MAIN-5', text: 'Code merged' }])
})
