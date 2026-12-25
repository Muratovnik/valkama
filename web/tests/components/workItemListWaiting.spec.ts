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

const awaited = (id: number, signal: string) => ({
  watch_id: `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`,
  condition: `on the signal ${signal}`,
  condition_message: { key: 'signal' as const, values: { signal } },
  expires_at: '2026-12-24T09:30:00Z',
})

it('names the condition a task waits for, held or left ready for its queue to keep', async () => {
  const wrapper = await list('en', [
    boardItem(2, 'dev', {
      work: { working: false, waits: 'watch' },
      awaited: [awaited(1, 'built'), awaited(2, 'reviewed')],
    }),
    boardItem(5, 'todo', { withheld: ['watch'], workable: false, awaited: [awaited(3, 'key')] }),
    // Handed out though it still waits: an outcome of it came that nobody heard.
    boardItem(6, 'todo', { withheld: [], workable: true, awaited: [awaited(4, 'late')] }),
  ])
  await flushPromises()
  const row = (reference: string) => wrapper.get(`tr:has([data-reference="${reference}"])`).text()
  expect(row('MAIN-2')).toContain('Waiting for a condition: on the signal built, and 1 more')
  expect(row('MAIN-5')).toContain('Waiting for a condition: on the signal key')
  expect(row('MAIN-6')).not.toContain('Waiting for a condition')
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
