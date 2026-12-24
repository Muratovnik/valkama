/** A late editor insertion must reach both the form and its review before either can submit. */
import { defineComponent, ref } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import RequestList from '@/features/input-requests/components/RequestList.vue'
import { requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'
import { EMPTY_DRAFT } from '@/features/input-requests/utils/validateAnswers.ts'

import { answerInputRequest } from '@/shared/api/inputRequestApi.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'
import { trackEditorUploads } from '@/shared/ui/editorUploads.ts'

import { requestList, twoQuestions } from '../support/inputRequests.ts'
import { pendingAnswer } from '../support/pendingAnswer.ts'
import { present } from '../support/present.ts'
import { keepsChoice, requestRows } from '../support/requestsHost.ts'
import { reviewRecommendations } from '../support/reviewRecommendations.ts'

vi.mock('@/shared/api/inputRequestApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/inputRequestApi.ts')>()),
  answerInputRequest: vi.fn(),
}))

const pending = ref(false)
const Editor = defineComponent({
  props: { disabled: Boolean },
  setup() {
    trackEditorUploads(pending)
  },
  template: '<textarea :disabled="disabled" />',
})
let wrapper: VueWrapper | undefined
afterEach(() => {
  wrapper?.unmount()
  pending.value = false
  vi.resetAllMocks()
})

function questions() {
  const [first, second] = twoQuestions()
  first.request.fields = [
    {
      id: 'route',
      label: 'Route',
      type: 'choice',
      required: true,
      options: [
        { id: 'skip', label: 'Skip' },
        { id: 'keep', label: 'Keep', recommended: true },
      ],
    },
    { id: 'text', label: 'Reason', type: 'text', required: false, options: [] },
  ]
  const entries = [first, second]
  const key = requestIdentity(first)
  wrapper = mount(RequestList, {
    props: {
      answered: [],
      drafts: { [key]: { ...EMPTY_DRAFT, answers: { text: 'Before' } } },
      entries,
      failed: false,
      loading: false,
      partial: false,
      recommendAll: true,
      result: requestList(entries),
      waiting: new Set(entries.map((entry) => requestIdentity(entry))),
      ...keepsChoice(() => present(wrapper, 'the list')),
    },
    attachTo: document.body,
    global: { plugins: [createAppI18n('en')], stubs: { MarkdownEditor: Editor } },
  })
  return { list: wrapper, key }
}

it('blocks a group confirmation while its editor can still change the outgoing text', async () => {
  const { list, key } = questions()
  await reviewRecommendations(list)
  pending.value = true
  await flushPromises()
  const accept = list.get('.request-recommended-confirm')
  await accept.trigger('click')
  expect(answerInputRequest).not.toHaveBeenCalled()
  expect(list.emitted('draft')).toBeUndefined()
  expect(list.get('textarea').attributes('disabled')).toBeUndefined()
  await list.setProps({
    drafts: { [key]: { ...EMPTY_DRAFT, answers: { text: 'After ![image](attachment)' } } },
  })
  pending.value = false
  await flushPromises()
  expect(list.find('.request-recommended-confirm').exists()).toBe(false)
  await reviewRecommendations(list)
  // The preview draws the Markdown the answer will be read as; the write carries its source.
  expect(list.get('.request-recommended-list').text()).toContain('Reason: After image')
  vi.mocked(answerInputRequest).mockImplementation(pendingAnswer)
  await list.get('.request-recommended-confirm').trigger('click')
  expect(vi.mocked(answerInputRequest).mock.calls[0]?.[1]).toEqual({
    route: 'keep',
    text: 'After ![image](attachment)',
  })
})

it('holds only this question’s write, keeping the editor usable', async () => {
  const { list, key } = questions()
  await list.setProps({ drafts: { [key]: { ...EMPTY_DRAFT, answers: { route: 'skip' } } } })
  await flushPromises()
  pending.value = true
  await flushPromises()
  const sendOnShow = () =>
    present(
      list.findAll('button').find((button) => button.isVisible() && button.text() === 'Send'),
      'Send',
    )
  const [upper, lower] = requestRows(list)
  await present(lower, 'second row').trigger('click')
  await flushPromises()
  expect(sendOnShow().attributes('disabled')).toBeUndefined()
  await present(upper, 'first row').trigger('click')
  await flushPromises()
  const one = sendOnShow()
  expect(one.attributes('disabled')).toBeDefined()
  expect(list.get('textarea').attributes('disabled')).toBeUndefined()
  await one.trigger('click')
  expect(answerInputRequest).not.toHaveBeenCalled()
  pending.value = false
  await flushPromises()
  vi.mocked(answerInputRequest).mockImplementation(pendingAnswer)
  await one.trigger('click')
  expect(answerInputRequest).toHaveBeenCalledTimes(1)
})
