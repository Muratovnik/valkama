/**
 * Returning work from its review, in the list of everything waiting.
 *
 * The owner's rule: a return says what to fix, so an empty one is never sent. The notes the owner
 * left on lines go with it, and while they wait the review says that only a return carries them.
 */
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import RequestList from '@/features/input-requests/components/RequestList.vue'
import { requestIdentity } from '@/features/input-requests/utils/requestIdentity.ts'
import type { RequestDraft } from '@/features/input-requests/utils/validateAnswers.ts'

import {
  addNote,
  noteKey,
  notesFor,
  readNotes,
  removeNote,
} from '@/entities/work-item/utils/reviewNotes.ts'

import { answerInputRequest } from '@/shared/api/inputRequestApi.ts'
import { fetchWorkItem } from '@/shared/api/planningApi.ts'
import { planningSpaceEntity } from '@/shared/api/platformPlanningRefs.ts'
import { i18n, messages } from '@/shared/i18n/index.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'

import { getButton, workItemFixture } from '../fixtures/workItem.ts'
import { answered, requestList } from '../support/inputRequests.ts'
import { EVERY } from '../support/purposeQuestions.ts'
import { keepsChoice } from '../support/requestsHost.ts'

vi.mock('@/shared/api/inputRequestApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/inputRequestApi.ts')>()),
  answerInputRequest: vi.fn(),
}))
vi.mock('@/shared/api/planningApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/planningApi.ts')>()),
  fetchWorkItem: vi.fn(),
}))
// The question is in view: a review reads its card once it is.
vi.mock('@vueuse/core', async (original) => {
  const { ref } = await import('vue')
  return {
    ...(await original<typeof import('@vueuse/core')>()),
    useElementVisibility: () => ref(true),
  }
})

const entry = EVERY['a review']()
const key = noteKey(
  planningSpaceEntity(entry.target.space_ref).resource_id,
  entry.request.work_item_id,
)
const remark = {
  project: 'demo',
  commit: 'a'.repeat(40),
  base: '',
  path: 'src/export.ts',
  side: 'new' as const,
  start: 4,
  end: 4,
  comment: 'Name the field here',
}
const SECOND = '22222222-2222-4222-8222-222222222223'
const mounted: VueWrapper[] = []

async function review({ sequence = false } = {}) {
  // One at a time stands only over two questions or more.
  const second = { ...entry, request: { ...entry.request, request_id: SECOND } }
  const entries = sequence ? [entry, second] : [entry]
  const wrapper: VueWrapper = mount(RequestList, {
    props: {
      answered: [],
      drafts: {},
      entries,
      failed: false,
      loading: false,
      partial: false,
      result: requestList([entry]),
      sequence,
      waitingTab: 'accept',
      waiting: new Set(entries.map((one) => requestIdentity(one))),
      ...keepsChoice(() => wrapper),
      onDraft: (id: string, draft: RequestDraft) => {
        const { drafts } = wrapper.props() as { drafts: Record<string, RequestDraft> }
        void wrapper.setProps({ drafts: { ...drafts, [id]: draft } })
      },
    },
    attachTo: document.body,
    global: {
      plugins: [
        createI18n({
          legacy: false,
          locale: 'en',
          messages,
          datetimeFormats: i18n.global.datetimeFormats.value,
        }),
      ],
    },
  })
  mounted.push(wrapper)
  await flushPromises()
  return wrapper
}
const part = (wrapper: VueWrapper) => wrapper.find('[data-request-return]')
const sendBack = (wrapper: VueWrapper) =>
  wrapper.get<HTMLButtonElement>('[data-request-return] .request-buttons button')
const accept = (wrapper: VueWrapper) =>
  getButton(wrapper, 'Accept the result').element as HTMLButtonElement

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(fetchWorkItem).mockResolvedValue(workItemFixture('Export', 8))
  vi.mocked(answerInputRequest).mockImplementation((given, answers, note = '') =>
    Promise.resolve({
      ...answered(given),
      request: { ...answered(given).request, answers, note },
    }),
  )
})
afterEach(() => {
  localStorage.clear()
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  while (notesFor(key).length) removeNote(key, 0)
})

describe('returning work from its review', () => {
  it('opens the field at the first press and sends nothing while it says nothing', async () => {
    const wrapper = await review()
    expect(part(wrapper).exists()).toBe(false)
    await getButton(wrapper, 'Return to work…').trigger('click')
    await flushPromises()
    expect(part(wrapper).exists()).toBe(true)
    expect(document.activeElement).toBe(wrapper.get('[data-request-return] textarea').element)
    for (const words of ['', '  \n ']) {
      await wrapper.get('[data-request-return] textarea').setValue(words)
      expect(sendBack(wrapper).element.disabled).toBe(true)
      await sendBack(wrapper).trigger('click')
      await wrapper
        .get('[data-request-return] textarea')
        .trigger('keydown', { key: 'Enter', ctrlKey: true })
    }
    expect(part(wrapper).text()).toContain('Write what to fix.')
    expect(answerInputRequest).not.toHaveBeenCalled()
  })

  it('sends what to fix with the second press, and holds the acceptance meanwhile', async () => {
    const wrapper = await review()
    await getButton(wrapper, 'Return to work…').trigger('click')
    expect(accept(wrapper).disabled).toBe(false)
    await wrapper.get('[data-request-return] textarea').setValue('The date is missing')
    expect(accept(wrapper).disabled).toBe(true)
    expect(wrapper.text()).toContain('clear the field to accept')
    // The press that opened the field does not close it over what is written.
    await getButton(wrapper, 'Return to work…').trigger('click')
    expect(part(wrapper).exists()).toBe(true)
    await sendBack(wrapper).trigger('click')
    await flushPromises()
    expect(vi.mocked(answerInputRequest).mock.calls.map(([, ...sent]) => sent.slice(0, 2))).toEqual(
      [[{ answer: 'return' }, 'The date is missing']],
    )
  })

  it('says that notes on lines wait, sends them with the return and forgets them once sent', async () => {
    expect(addNote(key, remark)).toBe(true)
    const wrapper = await review()
    expect(wrapper.get('[data-line-notes]').text()).toBe(
      'Notes on lines: 1. They go only with a return to work.',
    )
    await getButton(wrapper, 'Return to work…').trigger('click')
    expect(part(wrapper).text()).toContain('Name the field here')
    // A note on a line says what to fix, so it is a reason by itself.
    expect(sendBack(wrapper).element.disabled).toBe(false)
    await sendBack(wrapper).trigger('click')
    await flushPromises()
    const [sent] = vi.mocked(answerInputRequest).mock.calls
    expect(readNotes(String(sent?.[2]))).toEqual({ text: '', rows: [remark] })
    expect(notesFor(key)).toEqual([])
  })

  it('says over the answers, unopened, that the changes are not the ones marked read', async () => {
    const space = planningSpaceEntity(entry.target.space_ref).resource_id
    const card = workItemFixture('Export', 8)
    vi.mocked(fetchWorkItem).mockResolvedValue(card)
    const before = await review()
    expect(before.find('[data-review-warning]').exists()).toBe(false)
    const read = { commits: ['["demo","an earlier commit"]'], complete: [], files: [] }
    localStorage.setItem(
      `valkama:review:1:${JSON.stringify([space, card.work_item_id])}`,
      JSON.stringify(read),
    )
    const wrapper = await review()
    const warning = wrapper.get('[data-review-warning="changed"]')
    expect(warning.text()).toContain('Review the changes again before accepting')
    expect(warning.element.closest('[hidden], [data-state]')).toBeNull()
    const answers = wrapper.get('[data-request-answers]').element
    expect(warning.element.compareDocumentPosition(answers)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('asks for the same words one question at a time', async () => {
    const wrapper = await review({ sequence: true })
    const choice = wrapper.getComponent(ChoiceSelect)
    choice.vm.$emit('update:modelValue', 'return')
    await flushPromises()
    expect(part(wrapper).exists()).toBe(true)
    expect(sendBack(wrapper).element.disabled).toBe(true)
    await wrapper.get('[data-request-return] textarea').setValue('The date is missing')
    await sendBack(wrapper).trigger('click')
    await flushPromises()
    expect(answerInputRequest).toHaveBeenCalledOnce()
  })
})
