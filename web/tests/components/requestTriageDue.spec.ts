/**
 * The triage reminder in «Needs my answer»: one per space the read says is due, with how
 * many of its stack's cards wait unmarked and how long the oldest has waited; none when the read
 * says none is due; in Findings, separate from the questions of each kind; no question, so it
 * holds nothing to answer and focus does not go to it after an answer; and its «Show findings»,
 * which asks for the board of the line's own space narrowed to the cards it counts.
 */
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import InputRequestsHub from '@/features/input-requests/components/InputRequestsHub.vue'
import { requestListView } from '@/features/input-requests/utils/requestListView.ts'

import { answerInputRequest, fetchInputRequests } from '@/shared/api/inputRequestApi.ts'
import type { InputRequestList } from '@/shared/api/inputRequestModel.ts'
import { validateInputRequestDetail } from '@/shared/api/inputRequestModel.ts'
import { messages } from '@/shared/i18n/index.ts'

import group from '../fixtures/server/request-triage-group.json'
import { answered, requestEntry, requestList } from '../support/inputRequests.ts'
import { present } from '../support/present.ts'
import { answer } from '../support/radioAnswers.ts'
import { residentView } from '../support/residentView.ts'

vi.mock('@/shared/api/inputRequestApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/inputRequestApi.ts')>()),
  answerInputRequest: vi.fn(),
  fetchInputRequests: vi.fn(),
}))

const NOW = Date.parse('2026-11-19T12:00:00Z')
const NBSP = '\u{A0}'
/** Past MAIN's count, its oldest card three days and four hours in the stack. */
const MAIN = {
  space_ref: { data_scope_id: '11111111-1111-4111-8111-111111111111', space_key: 'MAIN' },
  space: { key: 'MAIN', name: 'Main' },
  count: 120,
  oldest_at: '2026-11-16T08:00:00Z',
}
/** Past ALPHA's age alone, its oldest card two hours and five minutes in the stack. */
const ALPHA = {
  // Another store's space, as an attached store's is.
  space_ref: { data_scope_id: '22222222-2222-4222-8222-222222222222', space_key: 'ALPHA' },
  space: { key: 'ALPHA', name: 'Alpha' },
  count: 1,
  oldest_at: '2026-11-19T09:55:00Z',
}
const wrappers: VueWrapper[] = []
residentView(requestListView)

function hub(list: InputRequestList, locale: 'en' | 'ru' = 'en') {
  vi.mocked(fetchInputRequests).mockResolvedValue(list)
  const wrapper = mount(InputRequestsHub, {
    props: { open: true },
    attachTo: document.body,
    global: {
      plugins: [createI18n({ legacy: false, locale, messages })],
      stubs: { teleport: true },
    },
  })
  wrappers.push(wrapper)
  return wrapper
}
const section = (wrapper: VueWrapper, name: string) =>
  present(
    wrapper.findAll('[role="tab"]').find((tab) => tab.text().startsWith(name)),
    name,
  )
const lines = (wrapper: VueWrapper) =>
  wrapper
    .findAll('[data-triage-due]')
    .map((line) => [line.attributes('data-triage-due'), line.get('[data-triage-due-words]').text()])

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  vi.resetAllMocks()
})
afterEach(async () => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  await flushPromises()
  vi.useRealTimers()
  document.body.replaceChildren()
})

describe('the triage reminder', () => {
  it('stands for each due space with how many wait unmarked and how long the oldest has', async () => {
    const wrapper = hub({ ...requestList(), triage_due: [MAIN, ALPHA] })
    await flushPromises()
    expect(lines(wrapper)).toEqual([
      ['MAIN', `Main · 120 awaiting triage, the oldest for 3${NBSP}d${NBSP}4${NBSP}h`],
      ['ALPHA', `Alpha · 1 awaiting triage for 2${NBSP}h${NBSP}5${NBSP}min`],
    ])
  })

  it('says it in Russian as well', async () => {
    const wrapper = hub({ ...requestList(), triage_due: [MAIN] }, 'ru')
    await flushPromises()
    expect(lines(wrapper)).toEqual([
      ['MAIN', `Main · ждут разбора 120, старшая${NBSP}— 3${NBSP}дн.${NBSP}4${NBSP}ч`],
    ])
  })

  it('stands nowhere when the read names no due space', async () => {
    const wrapper = hub(requestList())
    await flushPromises()
    // The question the read holds is drawn, so the line's absence is not an empty window's.
    expect(wrapper.findAll('[data-request-waiting]')).toHaveLength(1)
    expect(lines(wrapper)).toEqual([])
  })

  it('keeps the selected question kind while viewing the findings in a separate panel', async () => {
    const triage = validateInputRequestDetail(structuredClone(group))
    const wrapper = hub({ ...requestList([requestEntry(), triage]), triage_due: [MAIN] })
    await flushPromises()
    await section(wrapper, 'Choice').trigger('click')
    expect(wrapper.get('[data-request-waiting]').isVisible()).toBe(true)
    await section(wrapper, 'Findings').trigger('click')
    expect(wrapper.get('[data-request-waiting]').isVisible()).toBe(false)
    expect(wrapper.get('[data-triage-due]').isVisible()).toBe(true)
    await section(wrapper, 'Questions').trigger('click')
    expect(section(wrapper, 'Choice').attributes('aria-selected')).toBe('true')
    expect(wrapper.get('[data-request-waiting]').isVisible()).toBe(true)
  })

  it('never draws the empty question message over findings, even if the answer list is empty', async () => {
    const wrapper = hub({ ...requestList([]), triage_due: [MAIN, ALPHA] })
    await flushPromises()
    await section(wrapper, 'Findings').trigger('click')
    expect(lines(wrapper)).toHaveLength(2)
    expect(wrapper.get('[data-triage-due]').isVisible()).toBe(true)
    expect(section(wrapper, 'Findings').attributes('aria-selected')).toBe('true')
    const questions = section(wrapper, 'Questions').attributes('id')
    expect(wrapper.get(`[aria-labelledby="${questions}"]`).isVisible()).toBe(false)
  })

  it('takes no answer, and focus does not go to it after the last question is answered', async () => {
    const entry = requestEntry()
    const wrapper = hub({ ...requestList([entry]), triage_due: [MAIN] })
    await flushPromises()
    const line = wrapper.get('[data-triage-due]')
    // Its one control opens the board; nothing in it answers.
    expect(line.findAll('button, a, input, [tabindex]').map((one) => one.text())).toEqual([
      'Show findings',
    ])
    expect(line.attributes('data-request-waiting')).toBeUndefined()

    vi.mocked(answerInputRequest).mockResolvedValueOnce(answered(entry))
    vi.mocked(fetchInputRequests).mockResolvedValue({ ...requestList([]), triage_due: [MAIN] })
    await answer(wrapper, 'Yes')
    await present(
      wrapper.findAll('button').find((one) => one.text() === 'Send'),
      'Send',
    ).trigger('click')
    await flushPromises()
    // Focus stays on the question just answered, as it does with no line beside it.
    const card = wrapper.get('.request-card')
    expect(card.get('.request-state').text()).toMatch(/^You answered/u)
    expect(document.activeElement).toBe(card.element)
    expect(line.element.contains(document.activeElement)).toBe(false)
  })

  it('asks for the board of its own space, narrowed to the cards it counts, in either language', async () => {
    const wrapper = hub({ ...requestList(), triage_due: [MAIN, ALPHA] })
    await flushPromises()
    const show = (key: string) => wrapper.get(`[data-triage-due="${key}"] button`)
    expect(show('ALPHA').text()).toBe('Show findings')
    expect(show('ALPHA').attributes('aria-label')).toBe('Show findings of Alpha')
    await show('ALPHA').trigger('click')
    await show('MAIN').trigger('click')
    // The space is the line's, in the store the read found it in, whatever the window shows.
    expect(wrapper.emitted('open')).toEqual([
      [
        {
          module_id: 'planning',
          scope: { kind: 'space', space_ref: ALPHA.space_ref },
          state: { triage: true },
        },
      ],
      [
        {
          module_id: 'planning',
          scope: { kind: 'space', space_ref: MAIN.space_ref },
          state: { triage: true },
        },
      ],
    ])

    const ru = hub({ ...requestList(), triage_due: [MAIN] }, 'ru')
    await flushPromises()
    const button = ru.get('[data-triage-due="MAIN"] button')
    expect([button.text(), button.attributes('aria-label')]).toEqual([
      'Показать находки',
      'Показать находки пространства Main',
    ])
  })
})
