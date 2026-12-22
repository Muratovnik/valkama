/**
 * The mark «Start only on my word» on a question that takes work on. Beside the answer that does, it
 * says when agents may take the work: left alone, the line over the answers warns that they can at
 * once; marked, the same line says they wait, and the answer carries the wait. An answer that takes
 * nothing on never carries it. One by one the mark stands under that answer once it is chosen.
 *
 * A goal that waits so keeps the wait as a question on itself, which its card says beside the
 * state: it is no question to answer among the others there, and is read there once ended.
 */
import { effectScope } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import InputRequestsHub from '@/features/input-requests/components/InputRequestsHub.vue'
import RequestFoot from '@/features/input-requests/components/RequestFoot.vue'
import SequenceDecision from '@/features/input-requests/components/SequenceDecision.vue'
import { useItemQuestions } from '@/features/input-requests/composables/useItemQuestions.ts'
import { requestListView } from '@/features/input-requests/utils/requestListView.ts'

import { answerInputRequest, fetchInputRequests } from '@/shared/api/inputRequestApi.ts'
import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'

import { kindAnswer, requestEntry, requestList } from '../support/inputRequests.ts'
import { present } from '../support/present.ts'
import { EVERY, groupAsked, waitField } from '../support/purposeQuestions.ts'
import { residentView } from '../support/residentView.ts'

vi.mock('@/shared/api/inputRequestApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/inputRequestApi.ts')>()),
  answerInputRequest: vi.fn(),
  fetchInputRequest: vi.fn(),
  fetchInputRequests: vi.fn(),
}))

residentView(requestListView)
const wrappers: VueWrapper[] = []
beforeEach(() => {
  vi.resetAllMocks()
})
afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
})

async function asked(entry: InputRequestEntry) {
  vi.mocked(fetchInputRequests).mockResolvedValue(requestList([entry]))
  const wrapper = mount(InputRequestsHub, {
    props: { open: true },
    attachTo: document.body,
    global: { plugins: [createAppI18n('ru')], stubs: { teleport: true } },
  })
  wrappers.push(wrapper)
  await flushPromises()
  return wrapper
}
const mark = (wrapper: VueWrapper) => wrapper.find('[data-start-mark] input[type="checkbox"]')
async function press(wrapper: VueWrapper, name: string) {
  const button = wrapper.findAll('button').find((one) => one.text() === name)
  await present(button, `button ${name}`).trigger('click')
  await flushPromises()
}
const sent = () => vi.mocked(answerInputRequest).mock.calls.map(([, answers]) => answers)

const AT_ONCE = 'Цель будет принята, и агенты смогут сразу взять её задачи.'
const WAITS =
  'Цель будет принята, но агенты не возьмут её задачи, пока вы не нажмёте «Начать» в её карточке.'

describe('a goal the owner is asked to take on', () => {
  it('warns that agents can start at once, and says they wait once it is marked', async () => {
    const wrapper = await asked(EVERY['a new goal']())
    expect(wrapper.get('[data-start-mark]').text()).toBe('Начать только по моему слову')
    const line = () => wrapper.get('[data-request-effect]').text()
    expect(line()).toBe(AT_ONCE)
    // The line holds the room of both, so marking moves none of the buttons under it.
    const room = wrapper.findAll('.request-effect-room').map((words) => words.text())
    expect(room).toEqual(expect.arrayContaining([AT_ONCE, WAITS]))
    await mark(wrapper).setValue(true)
    expect(line()).toBe(WAITS)
  })

  it('starts at once where nothing is marked, and waits for the word where it is', async () => {
    await press(await asked(EVERY['a new goal']()), 'Одобрить: делать')
    expect(sent()).toEqual([{ answer: 'do' }])
    const marked = await asked(EVERY['a new goal']())
    await mark(marked).setValue(true)
    await press(marked, 'Одобрить: делать')
    expect(sent()).toEqual([{ answer: 'do' }, { answer: 'do', start: 'word' }])
  })

  it('carries no wait in an answer that takes nothing on', async () => {
    const wrapper = await asked(EVERY['a new goal']())
    await mark(wrapper).setValue(true)
    await press(wrapper, 'Не делать…')
    await press(wrapper, 'Не делать')
    expect(sent()).toEqual([{ answer: 'drop' }])
  })
})

it.each([
  ['a group to do', true],
  ['a goal whose time has come', true],
  // Beside a proposal to put off or to drop, the mark would read as part of that answer.
  ['a group to put off', false],
  ['a group not to do', false],
  // An accepted goal stays as it is, and a task starts with its goal.
  ['a goal to put off', false],
  ['a task filed in a goal', false],
] as const)('the row of %s has the mark: %s', async (about, has) => {
  const wrapper = await asked(EVERY[about]())
  expect(wrapper.findAll('[data-request-answers]')).toHaveLength(1)
  expect(mark(wrapper).exists()).toBe(has)
})

/** A group proposed to drop: the answer that takes it on stands second. */
const answers = (onWord: boolean) => [
  kindAnswer('Drop', { answer: 'drop' }),
  kindAnswer('Do', { answer: 'do' }, { start: { onWord, otherwise: '' } }),
]
describe('one by one', () => {
  it('the mark stands under the answer that takes work on, once it is chosen', async () => {
    const wrapper = mount(SequenceDecision, {
      props: {
        entry: groupAsked('drop'),
        answers: answers(false),
        busy: false,
        disabled: false,
        laterOpen: false,
        refreshable: false,
        sending: false,
      },
      global: { plugins: [createAppI18n('en')] },
    })
    wrappers.push(wrapper)
    const choose = async (value: string) => {
      wrapper.getComponent(ChoiceSelect).vm.$emit('update:modelValue', value)
      await flushPromises()
    }
    await choose('drop')
    expect(mark(wrapper).exists()).toBe(false)
    await choose('do')
    await mark(wrapper).setValue(true)
    expect(wrapper.emitted('start')).toEqual([[true]])
  })

  it('the mark made there is in sight in the row too, and stays there once unmarked', async () => {
    const still = { askingCancel: false, busy: false, changing: false, declining: false }
    const wrapper = mount(RequestFoot, {
      props: {
        ...still,
        answers: answers(false),
        disabled: false,
        dismissable: false,
        error: '',
        progress: undefined,
        refreshable: false,
        stuck: false,
        undecided: 0,
        waiting: true,
      },
      global: { plugins: [createAppI18n('en')] },
    })
    wrappers.push(wrapper)
    expect(mark(wrapper).exists()).toBe(false)
    await wrapper.setProps({ answers: answers(true) })
    expect(mark(wrapper).element).toMatchObject({ checked: true })
    await mark(wrapper).setValue(false)
    expect(wrapper.emitted('start')).toEqual([[false]])
    await wrapper.setProps({ answers: answers(false) })
    expect(mark(wrapper).element).toMatchObject({ checked: false })
  })
})

/** The wait of a goal, as the service keeps it: a question of no purpose, with one answer. */
function wait(change: Partial<InputRequestEntry['request']> = {}): InputRequestEntry {
  const entry = requestEntry()
  const request_id = '22222222-2222-4222-8222-222222222229'
  return { ...entry, request: { ...entry.request, request_id, fields: [waitField], ...change } }
}

/** What a card reads of these questions: which stand on it, and whether one waits. */
async function questions(...entries: InputRequestEntry[]) {
  vi.mocked(fetchInputRequests).mockResolvedValue(requestList(entries))
  const { target } = requestEntry()
  const scope = effectScope()
  const read = present(
    scope.run(() => useItemQuestions(() => target, vi.fn())),
    'the questions of a card',
  )
  await read.refresh()
  await flushPromises()
  const ids = read.entries.value.map(({ request }) => request.request_id)
  const said = { ids, waiting: read.waiting.value }
  scope.stop()
  return said
}

describe('the wait itself on its goal’s card', () => {
  it('is no question to answer while it stands, and the others are', async () => {
    const other = requestEntry()
    expect(await questions(wait())).toEqual({ ids: [], waiting: false })
    const ids = [other.request.request_id]
    expect(await questions(wait(), other)).toEqual({ ids, waiting: true })
  })

  it('stands in the discussion once ended', async () => {
    const ended = wait({ status: 'answered', answers: { start_on_word: 'start' } })
    const ids = [ended.request.request_id]
    expect(await questions(ended)).toEqual({ ids, waiting: false })
  })
})
