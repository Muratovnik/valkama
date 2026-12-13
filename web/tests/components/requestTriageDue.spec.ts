/**
 * The line «time to triage» in «Needs my answer»: one per space the read says is due, with how
 * many of its stack's cards wait unmarked and how long the oldest has waited; none when the read
 * says none is due; over «All» and the triage tab, not over another kind's; no question, so it
 * holds nothing to answer and focus does not go to it after an answer; and its «Show findings»,
 * which asks for the board of the line's own space narrowed to the cards it counts.
 */
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import InputRequestsHub from '@/features/input-requests/components/InputRequestsHub.vue'
import SequenceDecision from '@/features/input-requests/components/SequenceDecision.vue'
import { requestListView } from '@/features/input-requests/utils/requestListView.ts'

import { answerInputRequest, fetchInputRequests } from '@/shared/api/inputRequestApi.ts'
import type { InputRequestList } from '@/shared/api/inputRequestModel.ts'
import { validateInputRequestDetail } from '@/shared/api/inputRequestModel.ts'
import { i18n, messages } from '@/shared/i18n/index.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'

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
      plugins: [
        createI18n({
          legacy: false,
          locale,
          messages,
          datetimeFormats: i18n.global.datetimeFormats.value,
        }),
      ],
      stubs: { teleport: true },
    },
  })
  wrappers.push(wrapper)
  return wrapper
}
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
})

describe('the line «time to triage»', () => {
  it('stands for each due space with how many wait unmarked and how long the oldest has', async () => {
    const wrapper = hub({ ...requestList(), triage_due: [MAIN, ALPHA] })
    await flushPromises()
    expect(lines(wrapper)).toEqual([
      [
        'MAIN',
        `Time to triage · Main: 120 awaiting triage, the oldest for 3${NBSP}d${NBSP}4${NBSP}h`,
      ],
      [
        'ALPHA',
        `Time to triage · Alpha: 1 awaiting triage, the oldest for 2${NBSP}h${NBSP}5${NBSP}min`,
      ],
    ])
  })

  it('says it in Russian as well', async () => {
    const wrapper = hub({ ...requestList(), triage_due: [MAIN] }, 'ru')
    await flushPromises()
    expect(lines(wrapper)).toEqual([
      [
        'MAIN',
        `Пора разобрать · Main: ждут разбора 120, старшая${NBSP}— 3${NBSP}дн.${NBSP}4${NBSP}ч`,
      ],
    ])
  })

  it('stands nowhere when the read names no due space', async () => {
    const wrapper = hub(requestList())
    await flushPromises()
    // The question the read holds is drawn, so the line's absence is not an empty window's.
    expect(wrapper.findAll('[data-request-waiting]')).toHaveLength(1)
    expect(wrapper.find('[role="radiogroup"][aria-label="Question view"]').exists()).toBe(false)
    expect(wrapper.find('.request-recommended').exists()).toBe(false)
    expect(lines(wrapper)).toEqual([])
  })

  it('stands over «All» and the triage tab, and not over another kind', async () => {
    const triage = validateInputRequestDetail(structuredClone(group))
    const wrapper = hub({ ...requestList([requestEntry(), triage]), triage_due: [MAIN] })
    await flushPromises()
    const tab = (name: string) =>
      present(
        wrapper.findAll('[role="tab"]').find((one) => one.text().startsWith(name)),
        `tab ${name}`,
      )
    expect(lines(wrapper).map(([key]) => key)).toEqual(['MAIN'])
    const mode = '[role="radiogroup"][aria-label="Question view"]'
    expect(wrapper.get(mode).get('[aria-checked="true"]').text()).toBe('List')
    await tab('Choice').trigger('click')
    expect(lines(wrapper)).toEqual([])
    expect(wrapper.find(mode).exists()).toBe(false)
    await tab('Triage').trigger('click')
    expect(lines(wrapper).map(([key]) => key)).toEqual(['MAIN'])
    expect(wrapper.find(mode).exists()).toBe(false)
  })

  it('restores the kind, question and draft after opening findings and returning', async () => {
    const first = validateInputRequestDetail(structuredClone(group))
    const second = validateInputRequestDetail(structuredClone(group))
    second.request.request_id = '55555555-5555-4555-8555-555555555555'
    second.request.title = 'Second group'
    const wrapper = hub({
      ...requestList([first, second, requestEntry()]),
      triage_due: [MAIN],
    })
    await flushPromises()
    const control = (label: string) =>
      present(
        wrapper.findAll('button').find((button) => button.text() === label),
        label,
      )
    const triageTab = () =>
      present(
        wrapper.findAll('[role="tab"]').find((tab) => tab.text() === 'Triage 2'),
        'Triage 2',
      )
    expect(wrapper.text()).not.toContain('Waiting for an answer: 3')
    await triageTab().trigger('click')
    await control('One at a time').trigger('click')
    expect(
      wrapper.get('[role="radiogroup"][aria-label="Question view"] [aria-checked="true"]').text(),
    ).toBe('One at a time')
    const navigation = () => wrapper.get('[role="group"][aria-label="One question at a time"]')
    const activeId = () => wrapper.get('[data-visible-request]').attributes('data-visible-request')
    const firstId = activeId()
    expect(navigation().get('[role="status"]').text()).toBe('Question 1 of 2')
    await control('Next question').trigger('click')
    const chosenId = activeId()
    expect(navigation().get('[role="status"]').text()).toBe('Question 2 of 2')
    expect(chosenId).not.toBe(firstId)
    const finding = () =>
      wrapper.get('[data-findings]').get<HTMLInputElement>('input[type="checkbox"]')
    const decision = () => wrapper.getComponent(SequenceDecision).getComponent(ChoiceSelect)
    expect(finding().element.checked).toBe(true)
    await finding().setValue(false)
    await decision().vm.$emit('update:modelValue', 'later')
    await flushPromises()
    const day = '2099-01-21'
    await wrapper.get('input[type="date"]').setValue(day)

    await control('Spaces with findings to review (1)').trigger('click')
    await control('Show findings').trigger('click')
    expect(wrapper.emitted('open')).toHaveLength(1)
    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    await flushPromises()

    expect(triageTab().attributes('aria-selected')).toBe('true')
    expect(navigation().get('[role="status"]').text()).toBe('Question 2 of 2')
    expect(activeId()).toBe(chosenId)
    expect(finding().element.checked).toBe(false)
    await decision().vm.$emit('update:modelValue', 'later')
    await flushPromises()
    expect(wrapper.get<HTMLInputElement>('input[type="date"]').element.value).toBe(day)
    expect(answerInputRequest).not.toHaveBeenCalled()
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
