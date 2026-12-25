/**
 * Where a card's closing actions start and what they leave on the card.
 *
 * A move that closes work or puts it off is not sent as it is chosen from the state's menu: it
 * asks first, in place for a task's cancel and in a window for the rest. An accepted open goal
 * stands in no state, so its menu holds only its closing actions. Put-off work says until when
 * at the top of Overview, and a step a former holder marked is confirmed beside its mark.
 */
import { defineComponent, h, shallowRef } from 'vue'
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import InspectorOverview from '@/widgets/work-item-inspector/components/InspectorOverview.vue'
import InspectorStateRow from '@/widgets/work-item-inspector/components/InspectorStateRow.vue'
import { provideInspectorClosing } from '@/widgets/work-item-inspector/utils/useInspectorClosing.ts'
import type { InspectorClosing } from '@/widgets/work-item-inspector/utils/useInspectorClosing.ts'

import CancelReasonStrip from '@/features/work-item-closing/CancelReasonStrip.vue'

import { CancelListError } from '@/shared/api/planningApi.ts'
import { cancelWorkItem } from '@/shared/api/planningClosingApi.ts'
import type { PlanningWorkflow, WorkItem } from '@/shared/api/planningModel.ts'
import { messages } from '@/shared/i18n/index.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'

import { stateOf, workItemFixture } from '../fixtures/workItem.ts'

/** The card read again after a write. */
const reread = () => Promise.resolve()

vi.mock('@/shared/api/planningClosingApi.ts', () => ({ cancelWorkItem: vi.fn() }))

const i18n = (locale = 'en') => createI18n({ legacy: false, locale, messages, missingWarn: false })
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const STATES = [
  ['dev', 'Dev', 'active'],
  ['later', 'Later', 'deferred'],
  ['dropped', 'Dropped', 'cancelled'],
  ['done', 'Done', 'completed'],
  ['stuck', 'Stuck', 'blocked'],
] as const
const WORKFLOW: PlanningWorkflow = {
  workflow_id: id(700),
  name: 'Default',
  initial_state_id: id(900),
  states: STATES.map(([key, name, category], index) => ({
    state_id: id(900 + index),
    key,
    name,
    category,
    is_terminal: category === 'cancelled' || category === 'completed',
    position: index,
  })),
  transitions: [1, 2, 3, 4].map((to) => ({ from: id(900), to: id(900 + to) })),
}
const task = (): WorkItem => ({
  ...workItemFixture('Tray', 1),
  state: { ...WORKFLOW.states[0], position: undefined } as unknown as WorkItem['state'],
})
const goal = (container_state: WorkItem['container_state']): WorkItem => ({
  ...workItemFixture('Release', 1),
  kind: 'goal',
  state: null,
  container_state,
})

/** The state's row inside a card that owns its closing writes, which the test reads. */
function stateRow(item: WorkItem) {
  let closing: InspectorClosing | null = null
  const Card = defineComponent({
    setup() {
      closing = provideInspectorClosing({
        item: shallowRef(item),
        changed: vi.fn(),
        workflow: () => WORKFLOW,
      })
      return () =>
        h(InspectorStateRow, {
          asking: false,
          busy: false,
          item,
          spaceReading: false,
          workflow: WORKFLOW,
          writable: true,
        })
    },
  })
  const wrapper = mount(Card, { global: { plugins: [i18n()] } })
  return { wrapper, closing: closing as unknown as InspectorClosing }
}
const choose = async (wrapper: ReturnType<typeof stateRow>['wrapper'], value: string) => {
  wrapper.getComponent(ChoiceSelect).vm.$emit('update:modelValue', value)
  await flushPromises()
}
const options = (wrapper: ReturnType<typeof stateRow>['wrapper']) =>
  (
    (wrapper.getComponent(ChoiceSelect) as unknown as VueWrapper).props() as {
      options: { label: string }[]
    }
  ).options.map((option) => option.label)

beforeEach(() => vi.resetAllMocks())

describe("a task's state menu", () => {
  it('lists the states that end the work after those that go on with it', () => {
    expect(options(stateRow(task()).wrapper)).toEqual([
      'In progress',
      'Later',
      'Stuck',
      'Dropped',
      'Done',
    ])
  })

  it('asks the reason in place for a cancel, and opens the window for putting it off', async () => {
    const { wrapper, closing } = stateRow(task())
    await choose(wrapper, 'dropped')
    expect(wrapper.emitted()).not.toHaveProperty('fact')
    expect(closing.asking.value).toMatchObject({ key: 'dropped', name: 'Dropped' })
    expect(closing.shown.value).toBeNull()

    await choose(wrapper, 'later')
    expect(closing.shown.value).toBe('defer')
    expect(closing.asking.value).toBeNull()
  })
})

describe("an accepted open goal's state menu", () => {
  it('offers only its closing actions, confirming only while it awaits that', () => {
    expect(options(stateRow(goal('in_progress')).wrapper)).toEqual([
      'In progress',
      'Start only on my word',
      'Put off',
      'Cancel',
    ])
    const awaiting = stateRow(goal('awaiting_confirmation')).wrapper
    expect(options(awaiting)).toEqual([
      'Awaiting confirmation',
      'Confirm close',
      'Put off',
      'Cancel',
    ])
    expect(awaiting.get('[data-closing="confirm"]').text()).toBe('Confirm close')
    expect(stateRow(goal('in_progress')).wrapper.find('[data-closing="confirm"]').exists()).toBe(
      false,
    )
  })

  it('lists what a cancel closes when work is open under it, and asks in place otherwise', async () => {
    const working = stateRow(goal('in_progress'))
    await choose(working.wrapper, 'action:cancel')
    expect(working.closing.shown.value).toBe('cancel-goal')
    expect(working.closing.goal.value).toMatchObject({ key: 'dropped', name: 'Dropped' })

    const waiting = stateRow(goal('awaiting_confirmation'))
    await choose(waiting.wrapper, 'action:cancel')
    expect(waiting.closing.shown.value).toBeNull()
    expect(waiting.closing.asking.value).toMatchObject({ key: 'dropped', name: 'Dropped' })

    await waiting.wrapper.get('[data-closing="confirm"]').trigger('click')
    expect(waiting.closing.shown.value).toBe('confirm')
    expect(waiting.closing.goal.value).toMatchObject({ key: 'done', name: 'Done' })
  })
})

const strip = (item: WorkItem, locale = 'en') =>
  mount(CancelReasonStrip, {
    props: { item, state: { key: 'dropped', name: 'Dropped' } },
    global: { plugins: [i18n(locale)] },
    attachTo: document.body,
  })

describe('the reason a cancel asks in place', () => {
  it.each([
    [task(), 'Отменить задачу'],
    [goal(null), 'Отменить цель'],
    [{ ...goal(null), kind: 'stage' as const }, 'Отменить этап'],
  ] as const)(
    'names the irreversible choice and the exit separately in Russian: %s',
    async (item, action) => {
      const wrapper = strip(item, 'ru')
      const leave = wrapper.get('button.confirm-cancel')
      expect(leave.text()).toBe('Оставить как есть')
      expect(wrapper.get('button.confirm-go').text()).toBe(action)
      await leave.trigger('click')
      expect(wrapper.emitted('close')).toHaveLength(1)
      expect(cancelWorkItem).not.toHaveBeenCalled()
      wrapper.unmount()
    },
  )

  it('sends nothing without a reason, and cancels with it as the summary’s why', async () => {
    vi.mocked(cancelWorkItem).mockResolvedValue()
    const item = { ...task(), summary: { done: 'Half the tray', next: 'The rest' } }
    const wrapper = strip(item)
    expect(document.activeElement).toBe(wrapper.get('textarea').element)
    expect(wrapper.text()).toContain('Cancel QA-320? It closes as «Dropped».')
    await wrapper.get('button.confirm-go').trigger('click')
    expect(cancelWorkItem).not.toHaveBeenCalled()
    expect(wrapper.get('.field-error').text()).toBe('Say why it is cancelled.')

    await wrapper.get('textarea').setValue('Duplicate of QA-12')
    expect(wrapper.find('.field-error').exists()).toBe(false)
    await wrapper.get('button.confirm-go').trigger('click')
    await flushPromises()
    expect(cancelWorkItem).toHaveBeenCalledWith({
      id: 'QA-320',
      expectedRevision: item.revision,
      state: 'dropped',
      reason: 'Duplicate of QA-12',
      summary: {
        done: 'Half the tray',
        why: 'Duplicate of QA-12',
      },
    })
    expect(wrapper.emitted('done')).toHaveLength(1)
    wrapper.unmount()
  })

  it('goes on in the window when the server answers with a list, the reason kept', async () => {
    vi.mocked(cancelWorkItem).mockRejectedValue(
      new CancelListError({ cancels: [], dependents: [], list_token: 't1' }),
    )
    const wrapper = strip(goal(null))
    await wrapper.get('textarea').setValue('Not needed')
    await wrapper.get('button.confirm-go').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('list')).toEqual([['Not needed']])
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps the task as it was on Escape', async () => {
    const wrapper = strip(task())
    await wrapper.get('textarea').trigger('keydown', { key: 'Escape' })
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(cancelWorkItem).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})

const deferred = (until: Partial<NonNullable<WorkItem['deferred']>>): WorkItem => ({
  ...task(),
  state: { ...stateOf(task()), key: 'later', name: 'Later', category: 'deferred' },
  deferred: {
    until: null,
    until_item: null,
    until_comments: null,
    reason: 'After the release',
    since: '2026-11-01T10:00:00Z',
    by: { author: 'owner', session_id: null },
    reached_at: null,
    then: 'work',
    comes_back: 'ready',
    when: null,
    ...until,
  },
})
const hindrances = (item: WorkItem) => stateRow(item).wrapper
const DAY = '2026-11-20T00:00:00+00:00'

/** The lines the «i» after the state says once pressed, and what the «i» is called. */
async function putOff(until: Parameters<typeof deferred>[0]) {
  const card = hindrances(deferred(until))
  const about = card.get('.info-tip-trigger')
  await about.trigger('click')
  await flushPromises()
  const panels = document.querySelectorAll('[data-hindrance="deferred"]')
  expect(panels).toHaveLength(1)
  const lines = [...(panels[0]?.children ?? [])].map((line) => line.textContent?.trim())
  const presses = panels[0]?.querySelectorAll('button').length
  card.unmount()
  return { label: about.attributes('aria-label'), lines, presses }
}

describe('put-off work beside its state and a marked step on Overview', () => {
  // The state says that the work waits, and the card's facts keep to one line each: until when
  // and why is asked about once, at the «i» after it, whose name already says until when.
  it('keeps the terms and the reason behind the sign after the state', async () => {
    expect(await putOff({ until: DAY })).toEqual({
      label: 'Put off until November 20',
      lines: ['Put off until November 20 · then back to work', 'After the release'],
      presses: 0,
    })
    const card = await putOff({ until_item: 'QA-12' })
    expect(card.lines[0]).toBe('Put off until QA-12 closes · then back to work')
    const plain = hindrances(task())
    expect(plain.find('[data-hindrance]').exists()).toBe(false)
    expect(plain.find('.info-tip-trigger').exists()).toBe(false)
  })

  it('says until how many new comments, alone or with a day, whichever comes first', async () => {
    const counted = await putOff({ until_comments: 3 })
    expect(counted.lines[0]).toBe('Put off until 3 new comments · then back to work')
    const either = await putOff({ until: DAY, until_comments: 1 })
    expect(either.lines[0]).toBe(
      'Put off until November 20 or until 1 new comment, whichever comes first · then back to work',
    )
  })

  it('says what will be done then, by where the work will go and not by what was chosen', async () => {
    const asks = await putOff({ until: DAY, then: 'ask', comes_back: 'question' })
    expect(asks.lines[0]).toContain(' · then you are asked')
    // Chosen to go back, and nobody accepted it.
    const triage = await putOff({ until: DAY, comes_back: 'triage' })
    expect(triage.lines[0]).toContain(' · then back to triage')
    // It came, and the question stands on the card.
    const reached_at = '2026-11-20T00:00:01+00:00'
    const came = await putOff({ until: DAY, comes_back: 'question', reached_at })
    expect(came.lines).toEqual(['Put off until November 20', 'After the release'])
  })

  it('confirms a step its former holder marked by ticking it again', async () => {
    const marked = {
      id: id(701),
      text: 'Tray icon',
      done: true,
      claimed_by: '',
      done_by: 'worker-a',
      by_previous_holder: true,
    }
    const overview = (writable: boolean) =>
      mount(InspectorOverview, {
        props: { reread, item: { ...task(), checklist: [marked] }, writable },
        global: {
          plugins: [i18n()],
          stubs: { InspectorDescription: true, InspectorDiscussion: true, WorkItemOutcome: true },
        },
      })
    const wrapper = overview(true)
    const confirm = wrapper.get('.step-confirm')
    expect(confirm.text()).toBe('Confirm')
    expect(confirm.attributes('aria-label')).toBe('Confirm the condition Tray icon')
    await confirm.trigger('click')
    expect(wrapper.emitted('tick')).toEqual([[marked.id, true]])
    expect(overview(false).find('.step-confirm').exists()).toBe(false)
  })
})
