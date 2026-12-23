/**
 * Changing an answer in the widget: when it is offered, the form it opens, every way back
 * out of it and what a refusal keeps. The real keyboard is `production-question-answer.spec.ts`.
 */

import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import RequestCard from '@/features/input-requests/components/RequestCard.vue'
import { draftFromAnswer } from '@/features/input-requests/utils/answerChange.ts'
import { requestListView } from '@/features/input-requests/utils/requestListView.ts'
import { EMPTY_DRAFT } from '@/features/input-requests/utils/validateAnswers.ts'

import {
  changeInputRequestAnswer,
  fetchInputRequest,
  fetchInputRequests,
  InputRequestError,
} from '@/shared/api/inputRequestApi.ts'
import type { InputRequestEntry, InputRequestField } from '@/shared/api/inputRequestModel.ts'
import { createAppI18n, messages } from '@/shared/i18n/index.ts'

import {
  answered,
  firstAnswer,
  requestEntry,
  requestList,
  twoQuestions,
} from '../support/inputRequests.ts'
import { present } from '../support/present.ts'
import { waitField } from '../support/purposeQuestions.ts'
import { answer, checkedLabels, radios } from '../support/radioAnswers.ts'
import { RequestsHost, showRow } from '../support/requestsHost.ts'
import { residentView } from '../support/residentView.ts'

vi.mock('@/shared/api/inputRequestApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/inputRequestApi.ts')>()),
  changeInputRequestAnswer: vi.fn(),
  fetchInputRequest: vi.fn(),
  fetchInputRequests: vi.fn(),
}))

const route: InputRequestField = {
  id: 'route',
  label: 'Route',
  type: 'choice',
  required: true,
  options: [
    { id: 'keep', label: 'Keep' },
    { id: 'merge', label: 'Merge' },
  ],
}

function given(change: Partial<InputRequestEntry['request']>): InputRequestEntry {
  const entry = requestEntry()
  entry.request = {
    ...entry.request,
    fields: [route],
    status: 'answered',
    answers: {},
    ...firstAnswer,
    answered_by: 'user',
    by_person: true,
    resolved_at: '2026-10-24T12:00:00Z',
    revision: 2,
    ...change,
  }
  return entry
}
const entry = () =>
  given({ answers: { route: 'keep' }, field_notes: { route: 'Why' }, note: 'Whole' })

type Wrapper = VueWrapper
const wrappers: Wrapper[] = []
function card(subject: InputRequestEntry, props: Record<string, unknown> = {}) {
  const wrapper: Wrapper = mount(RequestCard, {
    props: {
      'entry': subject,
      'draft': EMPTY_DRAFT,
      'onUpdate:draft': (draft: unknown) => {
        void wrapper.setProps({ draft })
      },
      ...props,
    },
    attachTo: document.body,
    global: { plugins: [createAppI18n('en')] },
  })
  wrappers.push(wrapper)
  return wrapper
}
const buttonNamed = (wrapper: Wrapper, name: string) =>
  present(
    wrapper
      .findAll('button')
      .find((control) => control.text() === name || control.attributes('aria-label') === name),
    name,
  )
const offered = (wrapper: Wrapper) => wrapper.find('[aria-label="Change answer"]').exists()
const press = async (wrapper: Wrapper, name: string) => {
  await buttonNamed(wrapper, name).trigger('click')
  await flushPromises()
}
const textareaNamed = (wrapper: Wrapper, name: string) =>
  present(
    wrapper.findAll('textarea').find((area) => area.attributes('aria-label') === name),
    name,
  )

residentView(requestListView)

beforeEach(() => {
  vi.resetAllMocks()
})
afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
})

describe('changing an answer', () => {
  it('offers it only while the source can write and the task is open', () => {
    expect(offered(card(entry()))).toBe(true)
    const readOnly = entry()
    readOnly.target.writable = false
    expect(offered(card(readOnly))).toBe(false)
    const closed = card(entry(), { itemClosed: true })
    expect(offered(closed)).toBe(false)
    expect(closed.text()).toContain('Reopen the task to change this answer.')
    const full = entry()
    full.request.answer_version = 50
    full.request.history = Array.from({ length: 49 }, (_, index) => ({
      version: index + 1,
      answers: {},
      own: {},
      field_notes: {},
      note: null,
      answered_by: 'user',
      by_person: true,
      answered_at: '2026-10-24T11:00:00Z',
    }))
    const atLimit = card(full)
    expect(offered(atLimit)).toBe(false)
    expect(atLimit.text()).toContain('cannot be changed again')
    const declined = requestEntry()
    declined.request.status = 'declined'
    expect(offered(card(declined))).toBe(false)
  })

  it('does not offer it where the answer started the work under a goal', () => {
    const start = { answers: { start_on_word: 'start' } }
    expect(offered(card(given({ ...start, fields: [waitField] })))).toBe(false)
    const plain = [{ ...waitField, id: 'when' }]
    expect(offered(card(given({ answers: { when: 'start' }, fields: plain })))).toBe(true)
  })

  // An accepted review closed the task itself, and its answer stays as given even if the task
  // goes back to work: nothing to reopen the card for, which the reader has open already.
  it('names a way to change an answer of a closed task only where there is one', () => {
    const accepted = given({ purpose: 'review', answers: { route: 'keep' } })
    const closed = card(accepted, { itemClosed: true })
    expect(offered(closed)).toBe(false)
    expect(closed.text()).toContain('You answered')
    expect(closed.text()).not.toContain(messages.en.requests.reopenToChange)
    // «Откройте задачу» reads as opening the card; the way is back to work.
    expect(messages.ru.requests.reopenToChange).toContain('Верните задачу в работу')
  })

  it('keeps only words absent from the confirmed answer when reopening a draft', async () => {
    const saved = entry()
    const wrapper = card(saved, {
      draft: { ...draftFromAnswer(saved.request), changing: null },
    })
    await flushPromises()
    expect(wrapper.find('.request-unsent').exists()).toBe(false)
    await press(wrapper, 'Change answer')
    const note = textareaNamed(wrapper, 'Comment on the block of questions')
    expect((note.element as HTMLTextAreaElement).value).toBe('Whole')
    expect(buttonNamed(wrapper, 'Save change').attributes('disabled')).toBeDefined()
  })

  it('opens the same form on the answer in force, with Save off until it differs', async () => {
    const wrapper = card(entry())
    await press(wrapper, 'Change answer')
    expect(checkedLabels(wrapper)).toEqual(['Keep'])
    expect((textareaNamed(wrapper, 'Comment: Route').element as HTMLTextAreaElement).value).toBe(
      'Why',
    )
    expect(
      (textareaNamed(wrapper, 'Comment on the block of questions').element as HTMLTextAreaElement)
        .value,
    ).toBe('Whole')
    expect(wrapper.text()).not.toContain('Send')
    const save = buttonNamed(wrapper, 'Save change')
    expect(save.attributes('disabled')).toBeDefined()
    await answer(wrapper, 'Merge')
    expect(buttonNamed(wrapper, 'Save change').attributes('disabled')).toBeUndefined()
    await answer(wrapper, 'Keep')
    expect(buttonNamed(wrapper, 'Save change').attributes('disabled')).toBeDefined()
  })

  it('saves the change against the revision it opened on and folds on the new answer', async () => {
    const start = entry()
    const after = given({
      answers: { route: 'merge' },
      answer_version: 2,
      revision: 3,
      resolved_at: '2026-10-25T12:00:00Z',
      history: [
        {
          version: 1,
          answers: { route: 'keep' },
          own: {},
          field_notes: { route: 'Why' },
          note: 'Whole',
          answered_by: 'user',
          by_person: true,
          answered_at: '2026-10-24T12:00:00Z',
        },
      ],
    })
    vi.mocked(changeInputRequestAnswer).mockResolvedValue(after)
    const wrapper = card(start)
    await press(wrapper, 'Change answer')
    await answer(wrapper, 'Merge')
    await press(wrapper, 'Save change')
    expect(changeInputRequestAnswer).toHaveBeenCalledExactlyOnceWith(
      { ...start, request: { ...start.request, revision: 2 } },
      { route: 'merge' },
      { own: {}, field_notes: { route: 'Why' }, note: 'Whole' },
    )
    await flushPromises()
    expect(wrapper.find('input').exists()).toBe(false)
    expect(wrapper.get('.request-state').text()).toMatch(/changed ·/u)
    expect(document.activeElement).toBe(wrapper.get('.request-card').element)
    expect(wrapper.emitted('update:draft')?.at(-1)).toEqual([EMPTY_DRAFT])
    // What was replaced is behind its press, and says who said it and what.
    expect(wrapper.text()).not.toContain('Keep, ')
    const toggle = buttonNamed(wrapper, 'Previous answers (1)')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    await press(wrapper, 'Previous answers (1)')
    const version = wrapper.get('.request-history-version')
    expect(version.text()).toContain('You')
    expect(version.text()).toContain('Route: Keep; comment: Why')
    expect(version.text()).toContain('Whole')
  })

  it('cancels at once with nothing changed, and focus goes back to the way in', async () => {
    const wrapper = card(entry())
    await press(wrapper, 'Change answer')
    await press(wrapper, 'Cancel')
    expect(wrapper.find('input').exists()).toBe(false)
    expect(wrapper.find('.confirm-strip').exists()).toBe(false)
    expect(wrapper.emitted('update:draft')?.at(-1)).toEqual([EMPTY_DRAFT])
    expect(document.activeElement).toBe(buttonNamed(wrapper, 'Change answer').element)
  })

  it('asks before discarding a change, with focus on going on, and going on keeps it', async () => {
    const wrapper = card(entry())
    await press(wrapper, 'Change answer')
    await answer(wrapper, 'Merge')
    await press(wrapper, 'Cancel')
    expect(wrapper.get('.confirm-strip').text()).toContain('Discard the change to this answer?')
    const going = wrapper.get('.confirm-cancel')
    expect(going.text()).toBe('Continue')
    expect(document.activeElement).toBe(going.element)
    await going.trigger('click')
    await flushPromises()
    expect(wrapper.find('.confirm-strip').exists()).toBe(false)
    expect(checkedLabels(wrapper)).toEqual(['Merge'])
    await press(wrapper, 'Cancel')
    await wrapper.get('.confirm-go').trigger('click')
    await flushPromises()
    expect(wrapper.find('input').exists()).toBe(false)
    expect(wrapper.emitted('update:draft')?.at(-1)).toEqual([EMPTY_DRAFT])
    expect(wrapper.get('.request-option.is-chosen').text()).toContain('Keep')
  })

  it('takes Escape from inside the form as Cancel, leaving the surface around it open', async () => {
    const wrapper = card(entry())
    await press(wrapper, 'Change answer')
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    const outside = vi.fn()
    document.body.addEventListener('keydown', outside)
    present(radios(wrapper)[0], 'radio').element.dispatchEvent(escape)
    await flushPromises()
    document.body.removeEventListener('keydown', outside)
    expect(outside).not.toHaveBeenCalled()
    expect(wrapper.find('input').exists()).toBe(false)
  })

  it('reads a conflict as it does for an answer: the draft stays, and Check status moves on', async () => {
    const start = entry()
    vi.mocked(changeInputRequestAnswer).mockRejectedValue(
      new InputRequestError('revision_conflict', 409),
    )
    const newer = given({
      answers: { route: 'keep' },
      note: 'From elsewhere',
      answer_version: 2,
      revision: 5,
    })
    vi.mocked(fetchInputRequest).mockResolvedValue(newer)
    const wrapper = card(start)
    await press(wrapper, 'Change answer')
    await answer(wrapper, 'Merge')
    await press(wrapper, 'Save change')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('your draft is kept')
    expect(checkedLabels(wrapper)).toEqual(['Merge'])
    expect(buttonNamed(wrapper, 'Save change').attributes('disabled')).toBeDefined()
    await press(wrapper, 'Check status')
    await flushPromises()
    expect(wrapper.get('[data-current-answer]').text()).toContain('From elsewhere')
    expect(wrapper.get('[data-current-answer]').text()).toContain('Keep')
    expect(wrapper.get('[data-current-answer]').text()).toContain('version 2')
    expect(checkedLabels(wrapper)).toEqual(['Merge'])
    expect(buttonNamed(wrapper, 'Save change').attributes('disabled')).toBeUndefined()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    vi.mocked(changeInputRequestAnswer).mockResolvedValue(newer)
    await press(wrapper, 'Save change')
    expect(vi.mocked(changeInputRequestAnswer).mock.lastCall?.[0].request.revision).toBe(5)
  })

  it('shows a newer answer from a poll with the local draft before allowing another write', async () => {
    const start = entry()
    const wrapper = card(start)
    await press(wrapper, 'Change answer')
    await answer(wrapper, 'Merge')
    const moved = given({
      answers: { route: 'keep' },
      note: 'Moved',
      revision: 7,
      answer_version: 3,
    })
    await wrapper.setProps({ entry: moved })
    expect(wrapper.get('[data-current-answer]').text()).toContain('Moved')
    expect(wrapper.get('[role="alert"]').text()).toContain('your draft is kept')
    await press(wrapper, 'Save change')
    await flushPromises()
    expect(changeInputRequestAnswer).not.toHaveBeenCalled()
    // An older detail may arrive after a fresher list. It cannot release the conflict.
    vi.mocked(fetchInputRequest).mockResolvedValue(given({ revision: 7, answer_version: 2 }))
    await press(wrapper, 'Check status')
    expect(wrapper.get('[data-current-answer]').text()).toContain('Moved')
    expect(checkedLabels(wrapper)).toEqual(['Merge'])
    await wrapper.setProps({ entry: structuredClone(moved) })
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
    expect(buttonNamed(wrapper, 'Save change').attributes('disabled')).toBeDefined()
  })

  it('says a closed task in its own words, not as a conflict', async () => {
    vi.mocked(changeInputRequestAnswer).mockRejectedValue(
      new InputRequestError('workflow_guard', 409, { reason: 'item_closed' }),
    )
    const wrapper = card(entry())
    await press(wrapper, 'Change answer')
    await answer(wrapper, 'Merge')
    await press(wrapper, 'Save change')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('The task is closed')
  })

  it('stays open through the draft, which outlives the widget', () => {
    const start = entry()
    const wrapper = card(start, { draft: draftFromAnswer(start.request) })
    expect(checkedLabels(wrapper)).toEqual(['Keep'])
    expect(wrapper.text()).toContain('Save change')
  })

  // Moving on to the next question is for one just dealt with; a change is still this one's.
  it('keeps the keyboard on a question whose answer changed in the list', async () => {
    const [changedOne, waitingOne] = twoQuestions()
    const open = answered(changedOne)
    vi.mocked(fetchInputRequests).mockResolvedValue(requestList([open, waitingOne]))
    vi.mocked(changeInputRequestAnswer).mockResolvedValue({
      ...open,
      request: {
        ...open.request,
        answers: { proceed: false },
        answer_version: 2,
        history: [
          {
            version: 1,
            answers: { proceed: true },
            own: {},
            field_notes: {},
            note: null,
            answered_by: 'user',
            by_person: true,
            answered_at: '2026-10-24T12:00:00Z',
          },
        ],
        revision: 3,
      },
    })
    const wrapper = mount(RequestsHost, {
      props: { open: true },
      attachTo: document.body,
      global: {
        plugins: [createAppI18n('en')],
        stubs: { teleport: true },
      },
    })
    wrappers.push(wrapper)
    await flushPromises()
    await showRow(wrapper, changedOne.request.title)
    await press(wrapper, 'Change answer')
    const changing = present(
      wrapper
        .findAll('.request-card')
        .find((candidate) => candidate.text().includes('Save change')),
      'the card being changed',
    )
    await changing.get('input[type="radio"][value="false"]').setValue(true)
    await flushPromises()
    await press(wrapper, 'Save change')
    await flushPromises()
    expect(changeInputRequestAnswer).toHaveBeenCalledOnce()
    expect(document.activeElement).toBe(changing.element)
  })
})
