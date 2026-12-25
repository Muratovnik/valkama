/**
 * A list row of ready work says under its title what a watch brought while nobody took it
 * (`useOutcomeWords`), and the list's own find finds it there as it reads.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'

import { boardItem } from '../fixtures/board.ts'
import cameBack from '../fixtures/server/card-came-back.json'
import { count, current, items, list, open, stubHighlights } from '../support/listFind.ts'

const { watch_outcomes } = cameBack.state.payload.work_item

beforeEach(stubHighlights)
afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

it('says what a watch brought on the row it came to alone, and the find finds it', async () => {
  const outcomes = watch_outcomes as WorkItemBrief['watch_outcomes']
  const came = boardItem(5, 'todo', { watch_outcomes: outcomes })
  const wrapper = await list('en', [...items, came])
  expect(wrapper.findAll('[data-part="outcome-reason"]').map((line) => line.text())).toEqual([
    'The condition came: the signal key-came came',
  ])
  const text = 'the signal key-came came'
  await open(wrapper, text)
  expect(count()).toBe('1 of 1')
  expect(current()).toEqual([{ row: 'MAIN-5', text }])
  wrapper.unmount()
})
