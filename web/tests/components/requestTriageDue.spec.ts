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

import SequenceDecision from '@/features/input-requests/components/SequenceDecision.vue'
import { requestListView } from '@/features/input-requests/utils/requestListView.ts'

import { answerInputRequest, fetchInputRequests } from '@/shared/api/inputRequestApi.ts'
import type { InputRequestList } from '@/shared/api/inputRequestModel.ts'
import { validateInputRequestDetail } from '@/shared/api/inputRequestModel.ts'
import { i18n, messages } from '@/shared/i18n/index.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'

import group from '../fixtures/server/request-triage-group.json'
import { chooseInMenu, inboxChoice, inboxMenu } from '../support/inboxMenu.ts'
import {
  answered,
  requestEntry,
  requestList,
  twoQuestions,
  unavailableSource,
} from '../support/inputRequests.ts'
import { present } from '../support/present.ts'
import { answer, checkedLabels } from '../support/radioAnswers.ts'
import { RequestsHost } from '../support/requestsHost.ts'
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
  const wrapper = mount(RequestsHost, {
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
const section = (wrapper: VueWrapper, name: string) =>
  present(
    wrapper.findAll('[role="tab"]').find((tab) => tab.text().startsWith(name)),
    name,
  )
const lines = (wrapper: VueWrapper) =>
  wrapper
    .findAll('[data-triage-due]')
    .map((line) => [line.attributes('data-triage-due'), line.get('[data-triage-due-words]').text()])

const buttonNamed = (wrapper: VueWrapper, label: string) =>
  present(
    wrapper.findAll('button').find((button) => button.text() === label),
    label,
  )
const steps = '[role="group"][aria-label="Question navigation"]'
const place = (wrapper: VueWrapper) => wrapper.get(`${steps} .request-navigator-now`).text()
const next = (wrapper: VueWrapper) =>
  wrapper.get(`${steps} button[aria-label="Next question"]`).trigger('click')

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  vi.resetAllMocks()
})
afterEach(async () => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  await flushPromises()
  vi.useRealTimers()
})

describe('the triage reminder', () => {
  it('keeps available findings, qualifies their count and retries the failed source', async () => {
    const list = requestList([])
    list.coverage.push(unavailableSource('BROKEN', 'store_not_attached'))
    const wrapper = hub({ ...list, triage_due: [MAIN] })
    await flushPromises()
    const tab = section(wrapper, 'Triage')
    await tab.trigger('click')
    const panel = wrapper.get(`[role="tabpanel"][aria-labelledby="${tab.attributes('id')}"]`)
    expect(tab.text()).toBe('Triage 120+')
    expect(panel.text()).toContain('BROKEN: Store not attached')
    expect(panel.text()).toContain('120 awaiting triage')
    vi.mocked(fetchInputRequests).mockResolvedValue({
      ...requestList([]),
      triage_due: [MAIN, ALPHA],
    })
    await wrapper.get('button[aria-label="Refresh"]').trigger('click')
    await flushPromises()
    expect(section(wrapper, 'Triage').text()).toBe('Triage 121')
    expect(panel.text()).not.toContain('BROKEN')
  })

  it('does not mistake a missed source for zero findings', async () => {
    const list = requestList([])
    list.coverage.push(unavailableSource('BROKEN', 'store_not_attached'))
    const wrapper = hub(list)
    await flushPromises()
    const tab = section(wrapper, 'Triage')
    await tab.trigger('click')
    const panel = wrapper.get(`[role="tabpanel"][aria-labelledby="${tab.attributes('id')}"]`)
    expect(panel.text()).toContain('No findings are due in the sources checked.')
    expect(panel.text()).toContain('BROKEN: Store not attached')
  })

  it('reports a total outage on each section and recovers without leaving the window', async () => {
    const wrapper = hub({
      ...requestList([]),
      coverage: [unavailableSource('BROKEN', 'store_not_attached')],
    })
    await flushPromises()
    expect(wrapper.emitted('count')?.at(-1)).toEqual(['unknown'])
    expect(wrapper.text()).toContain('Questions could not be refreshed.')
    expect(wrapper.text()).not.toContain('No questions in the sources checked.')
    const tab = section(wrapper, 'Triage')
    await tab.trigger('click')
    const panel = wrapper.get(`[role="tabpanel"][aria-labelledby="${tab.attributes('id')}"]`)
    expect(panel.text()).toContain('Could not refresh findings.')
    expect(panel.text()).not.toContain('No findings')
    vi.mocked(fetchInputRequests).mockResolvedValue(requestList([]))
    await wrapper.get('button[aria-label="Refresh"]').trigger('click')
    await flushPromises()
    expect(panel.text()).toContain('No findings are due for review.')
    expect(wrapper.emitted('count')?.at(-1)).toEqual([{ value: 0, incomplete: false }])
  })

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
    expect(inboxMenu(wrapper)).toEqual([])
    expect(wrapper.find('.request-recommended').exists()).toBe(false)
    expect(lines(wrapper)).toEqual([])
  })

  it('keeps the selected question kind while viewing the findings in a separate panel', async () => {
    const triage = validateInputRequestDetail(structuredClone(group))
    triage.request.created_at = '2026-11-18T10:00:00Z'
    const wrapper = hub({ ...requestList([requestEntry(), triage]), triage_due: [MAIN] })
    await flushPromises()
    expect(inboxChoice(wrapper, 'view')?.value).toBe('list')
    expect(inboxChoice(wrapper, 'kind')?.options.map(({ label }) => label)).toEqual([
      'All',
      'Choice 1',
      'Triage 1',
    ])
    await chooseInMenu(wrapper, 'kind', 'Choice 1')
    expect(wrapper.get('[data-request-waiting]').isVisible()).toBe(true)
    await section(wrapper, 'Triage').trigger('click')
    expect(wrapper.get('[data-request-waiting]').isVisible()).toBe(false)
    expect(wrapper.get('[data-triage-due]').isVisible()).toBe(true)
    expect(inboxMenu(wrapper)).toEqual([])
    await section(wrapper, 'Answer').trigger('click')
    expect(inboxChoice(wrapper, 'kind')?.value).toBe('choice')
    expect(wrapper.get('[data-request-waiting]').isVisible()).toBe(true)
    expect(inboxChoice(wrapper, 'view')).toBeUndefined()
    await chooseInMenu(wrapper, 'kind', 'Triage 1')
    expect(wrapper.get('[data-triage-due]').isVisible()).toBe(false)
    expect(inboxChoice(wrapper, 'view')).toBeUndefined()
    // The narrowing stands over the list, and removing it there brings every kind back.
    const chip = wrapper.get<HTMLElement>('[data-part="kind"]')
    expect(chip.text()).toBe('Triage 1')
    chip.element.focus()
    await chip.trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-part="kind"]').exists()).toBe(false)
    expect(document.activeElement).toBe(section(wrapper, 'Answer').element)
    await chooseInMenu(wrapper, 'view', 'One at a time')
    expect(wrapper.findComponent(SequenceDecision).exists()).toBe(true)
    await chooseInMenu(wrapper, 'kind', 'Triage 1')
    expect(wrapper.findComponent(SequenceDecision).exists()).toBe(false)
    expect(wrapper.find('[data-findings]').exists()).toBe(true)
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
    const control = (label: string) => buttonNamed(wrapper, label)
    await chooseInMenu(wrapper, 'kind', 'Triage 2')
    await chooseInMenu(wrapper, 'view', 'One at a time')
    expect(inboxChoice(wrapper, 'view')?.value).toBe('single')
    const activeId = () => wrapper.get('[data-visible-request]').attributes('data-visible-request')
    const firstId = activeId()
    expect(place(wrapper)).toBe('Question 1 of 2')
    await next(wrapper)
    const chosenId = activeId()
    expect(place(wrapper)).toBe('Question 2 of 2')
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

    await chooseInMenu(wrapper, 'view', 'List')
    await chooseInMenu(wrapper, 'view', 'One at a time')
    expect(activeId()).toBe(chosenId)
    expect(finding().element.checked).toBe(false)
    expect(decision().props()).toMatchObject({ modelValue: 'later' })
    expect(wrapper.get<HTMLInputElement>('input[type="date"]').element.value).toBe(day)

    await chooseInMenu(wrapper, 'kind', 'Choice 1')
    expect(inboxChoice(wrapper, 'view')).toBeUndefined()
    expect(wrapper.find(steps).exists()).toBe(false)
    expect(wrapper.findAll('[data-request-waiting]')).toHaveLength(1)
    expect(wrapper.text()).not.toContain('Question 1 of 1')
    await chooseInMenu(wrapper, 'kind', 'Triage 2')
    expect(activeId()).toBe(firstId)
    await next(wrapper)
    expect(activeId()).toBe(chosenId)
    expect(finding().element.checked).toBe(false)

    await section(wrapper, 'Triage').trigger('click')
    await control('Show findings').trigger('click')
    expect(wrapper.emitted('open')).toHaveLength(1)
    // The board opens in another tab, and this one is only out of sight.
    await wrapper.setProps({ open: false, kept: true })
    await wrapper.setProps({ open: true })
    await flushPromises()

    expect(section(wrapper, 'Triage').attributes('aria-selected')).toBe('true')
    await section(wrapper, 'Answer').trigger('click')
    await flushPromises()
    expect(inboxChoice(wrapper, 'kind')?.value).toBe('triage')
    expect(place(wrapper)).toBe('Question 2 of 2')
    expect(activeId()).toBe(chosenId)
    expect(finding().element.checked).toBe(false)
    await decision().vm.$emit('update:modelValue', 'later')
    await flushPromises()
    expect(wrapper.get<HTMLInputElement>('input[type="date"]').element.value).toBe(day)
    expect(answerInputRequest).not.toHaveBeenCalled()
  })

  it('keeps the result and the last waiting question accessible when a sequence shrinks', async () => {
    const [first, last] = twoQuestions()
    const wrapper = hub(requestList([first, last]))
    await flushPromises()
    const press = (label: string) => buttonNamed(wrapper, label).trigger('click')
    await chooseInMenu(wrapper, 'view', 'One at a time')
    expect(place(wrapper)).toBe('Question 1 of 2')
    await answer(wrapper, 'Yes')
    vi.mocked(answerInputRequest).mockResolvedValueOnce(answered(first))
    vi.mocked(fetchInputRequests).mockResolvedValue(requestList([last]))
    await press('Send')
    await flushPromises()
    expect(inboxChoice(wrapper, 'view')).toBeUndefined()
    expect(place(wrapper)).toBe('Waiting for an answer: 1')
    expect(wrapper.get('.request-state').text()).toMatch(/^You answered/u)
    expect(wrapper.get('[data-request-waiting]').text()).toContain('Older question')
    await press('Remove from list')
    await flushPromises()
    await answer(wrapper, 'Yes')
    expect(wrapper.find(steps).exists()).toBe(false)
    expect(wrapper.findAll('.request-card')).toHaveLength(1)
    expect(wrapper.get('[data-request-waiting]').text()).toContain('Older question')
    expect(checkedLabels(wrapper)).toEqual(['Yes'])
    expect(answerInputRequest).toHaveBeenCalledTimes(1)
    vi.mocked(answerInputRequest).mockResolvedValueOnce(answered(last))
    vi.mocked(fetchInputRequests).mockResolvedValue(requestList([]))
    await press('Send')
    await flushPromises()
    expect(wrapper.findAll('[data-request-waiting]')).toHaveLength(0)
    expect(wrapper.get('.request-state').text()).toMatch(/^You answered/u)
    await press('Remove from list')
    expect(wrapper.findAll('.request-card')).toHaveLength(0)
  })

  it('never draws the empty question message over findings, even if the answer list is empty', async () => {
    const wrapper = hub({ ...requestList([]), triage_due: [MAIN, ALPHA] })
    await flushPromises()
    await section(wrapper, 'Triage').trigger('click')
    expect(lines(wrapper)).toHaveLength(2)
    expect(wrapper.get('[data-triage-due]').isVisible()).toBe(true)
    expect(section(wrapper, 'Triage').attributes('aria-selected')).toBe('true')
    const questions = section(wrapper, 'Answer').attributes('id')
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
    await section(wrapper, 'Triage').trigger('click')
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
    await section(ru, 'Разобрать').trigger('click')
    const button = ru.get('[data-triage-due="MAIN"] button')
    expect([button.text(), button.attributes('aria-label')]).toEqual([
      'Показать находки',
      'Показать находки пространства Main',
    ])
  })
})
