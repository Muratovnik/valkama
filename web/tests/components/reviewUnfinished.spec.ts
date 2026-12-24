/**
 * What is not closed stands over the answers of a review on its card and leads to its place, so
 * that accepting is not a press made without knowing of it.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import InspectorOverview from '@/widgets/work-item-inspector/components/InspectorOverview.vue'

import { fetchInputRequests } from '@/shared/api/inputRequestApi.ts'
import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'

import { workItemFixture } from '../fixtures/workItem.ts'
import { requestEntry, requestList } from '../support/inputRequests.ts'
import { EVERY } from '../support/purposeQuestions.ts'
import { plugins, reread, track, unmountAll } from '../support/threadCard.ts'

vi.mock('@/shared/api/inputRequestApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/inputRequestApi.ts')>()),
  fetchInputRequests: vi.fn(),
}))

const step = (n: number, change: Partial<WorkItem['checklist'][number]> = {}) => ({
  id: `00000000-0000-4000-8000-00000000090${n}`,
  text: `Condition ${n}`,
  done: true,
  claimed_by: '',
  done_by: 'codex (session 71aa0000)',
  by_previous_holder: false,
  ...change,
})
const review = EVERY['a review']()
const other = requestEntry()
other.request = {
  ...other.request,
  request_id: '00000000-0000-4000-8000-000000000999',
  work_item_id: review.request.work_item_id,
}

async function open(checklist: WorkItem['checklist'], questions: InputRequestEntry[]) {
  vi.mocked(fetchInputRequests).mockResolvedValue(requestList(questions))
  const wrapper = mount(InspectorOverview, {
    attachTo: document.body,
    props: {
      item: { ...workItemFixture('Export', 8), checklist },
      target: review.target,
      reread,
      writable: true,
    },
    global: { plugins },
  })
  track(wrapper)
  await flushPromises()
  await flushPromises()
  return wrapper
}

beforeEach(() => vi.mocked(fetchInputRequests).mockReset())
afterEach(unmountAll)

it('names the open conditions and questions over the answers, and leads to each', async () => {
  const wrapper = await open(
    [step(1), step(2, { done: false, done_by: '' }), step(3, { by_previous_holder: true })],
    [review, other],
  )
  const left = wrapper.get('[data-review-lead] [data-review-unfinished]')
  const rows = left.findAll('[data-unfinished]')
  expect(rows.map((row) => row.attributes('data-unfinished'))).toEqual([
    'open',
    'confirm',
    'question',
  ])
  expect(left.text()).toContain('Not closed: 3')
  expect(rows[0]?.text()).toBe('Condition not met: Condition 2')
  const answers = wrapper.get('[data-review-lead] [data-request-answers]').element
  expect(left.element.compareDocumentPosition(answers)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)

  await rows[0]?.trigger('click')
  await flushPromises()
  expect(document.activeElement?.textContent).toBe('Condition 2')
  await rows[2]?.trigger('click')
  await flushPromises()
  const question = wrapper.get(`[data-visible-request="${other.request.request_id}"]`)
  expect(question.element.contains(document.activeElement)).toBe(true)
})

it('says nothing where all is closed', async () => {
  const wrapper = await open([step(1)], [review])
  expect(wrapper.find('[data-review-lead] [data-request-answers]').exists()).toBe(true)
  expect(wrapper.find('[data-review-unfinished]').exists()).toBe(false)
})
