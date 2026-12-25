/**
 * A task's outcome as its card heads it: what the task came to once it is closed or waits for its
 * review, and an earlier outcome while the work is open again.
 */
import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'

import WorkItemOutcome from '@/entities/work-item/components/WorkItemOutcome.vue'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import { stateOf, workItemFixture } from '../fixtures/workItem.ts'

const task: WorkItem = {
  ...workItemFixture('Task', 5),
  summary: { done: 'Cancelled by the owner.', next: '', why: 'The plan changed.\n\nSee it.' },
}
const state = (category: 'cancelled' | 'completed' | 'review') => ({ ...stateOf(task), category })

function said(over: Partial<WorkItem>) {
  const wrapper = mount(WorkItemOutcome, {
    props: { item: { ...task, ...over } },
    global: { plugins: [createAppI18n('en')] },
  })
  return ['h3', '.outcome-preview-text'].map((part) => wrapper.get(part).text())
}

it('says of cancelled work why, and of work done what was done', () => {
  expect(said({ open: false, state: state('cancelled') })).toEqual([
    'Task outcome',
    'Cancelled by the owner. The plan changed.',
  ])
  expect(said({ open: false, state: state('completed') })).toEqual([
    'Task outcome',
    'Cancelled by the owner.',
  ])
})

it('calls what an earlier close left on open work an earlier outcome, and a review’s its own', () => {
  expect(said({})[0]).toBe('Outcome recorded earlier')
  expect(said({ state: state('review') })[0]).toBe('Task outcome')
})
