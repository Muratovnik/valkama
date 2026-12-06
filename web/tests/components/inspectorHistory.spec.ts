import { defineComponent, h, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import HistoryFilterBar from '@/widgets/work-item-inspector/components/HistoryFilterBar.vue'
import InspectorActivity from '@/widgets/work-item-inspector/components/InspectorActivity.vue'
import InspectorExecution from '@/widgets/work-item-inspector/components/InspectorExecution.vue'
import {
  groupHistory,
  matchesRecorded,
} from '@/widgets/work-item-inspector/utils/historyRecords.ts'
import { useInspectorExecution } from '@/widgets/work-item-inspector/utils/useInspectorExecution.ts'

import OpenAction from '@/features/session-open/OpenAction.vue'

import { fetchExecutionHistory, stopLaunch } from '@/shared/api/executionApi.ts'
import { validateHistory } from '@/shared/api/executionModel.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'
import { activityMessages } from '@/shared/i18n/activityMessages.ts'
import { messages } from '@/shared/i18n/index.ts'
import { useSettingsStore } from '@/shared/stores/settingsStore.ts'
import type { LaunchRefused, LaunchStopped } from '@/shared/types/launch.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

import { executionHistory } from '../browser/executionFixtures.ts'
import { boardWorkflow } from '../fixtures/board.ts'
import { workItemFixture } from '../fixtures/workItem.ts'
import { textBefore } from '../support/documentOrder.ts'
import { present } from '../support/present.ts'
import { root } from '../support/threadCard.ts'

// The stop and the read of the attempts answer as the test says; nothing else here calls them.
vi.mock('@/shared/api/executionApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/executionApi.ts')>()),
  fetchExecutionHistory: vi.fn(),
  stopLaunch: vi.fn(),
}))

afterEach(() => {
  vi.unstubAllGlobals()
})

function plugins() {
  return [
    createI18n({
      legacy: false,
      locale: 'en',
      messages: { en: { ...messages.en, ...activityMessages.en } },
    }),
  ]
}

/** What an event carries when no call proved who wrote it. */
const unproved = { state: 'unconfirmed', source: null, session_id: null, agent_id: null } as const

function activityItem() {
  const item = workItemFixture('History task', 1)
  item.events = [
    {
      action: 'created',
      author: 'A',
      at: '2026-10-22T10:00:00Z',
      detail: 'earlier',
      identity: unproved,
    },
    {
      action: 'claimed',
      author: 'B',
      at: '2026-10-23T10:00:00Z',
      detail: 'needle in detail',
      identity: unproved,
    },
  ]
  item.refs = [
    {
      kind: 'url',
      value: 'https://example.com/sha-hidden-123',
      label: 'delivery',
      author: 'A',
      at: '2026-10-23T11:00:00Z',
    },
  ]
  return item
}

describe('recorded history', () => {
  it('orders dates newest first, preserves ties and puts unknown times last', () => {
    const records = [
      { id: 'unknown', at: 'not a date' },
      { id: 'old', at: '2026-10-22T10:00:00Z' },
      { id: 'first', at: '2026-10-23T10:00:00Z' },
      { id: 'second', at: '2026-10-23T10:00:00Z' },
    ]
    const groups = groupHistory(records, (entry) => entry.at)
    expect(groups.map((group) => group.records.map((entry) => entry.id))).toEqual([
      ['first', 'second'],
      ['old'],
      ['unknown'],
    ])
    expect(groups.at(-1)?.date).toBeNull()
    expect(records[0]?.id).toBe('unknown')
  })

  it('searches nested recorded results, evidence and session context', () => {
    const attempt = present(validateHistory(executionHistory).executions[0], 'execution')
    expect(
      matchesRecorded(attempt, present(attempt.sessions[0], 'session').session_id.toUpperCase()),
    ).toBe(true)
    expect(
      matchesRecorded({ result: { oracle: 'Evidence beyond preview' } }, ' BEYOND PREVIEW '),
    ).toBe(true)
    expect(matchesRecorded(attempt, 'missing-field-value')).toBe(false)
  })

  it('filters full activity fields, distinguishes no matches and resets for a different item', async () => {
    const wrapper = mount(InspectorActivity, {
      props: { item: activityItem() },
      global: { plugins: plugins() },
    })
    expect(wrapper.findAll('li').map((entry) => entry.text())).toEqual([
      expect.stringContaining('sha-hidden-123'),
      expect.stringContaining('needle in detail'),
      expect.stringContaining('earlier'),
    ])
    await wrapper.getComponent(VTextInput).setValue('sha-hidden-123')
    expect(wrapper.findAll('li')).toHaveLength(1)
    await present(wrapper.findAllComponents(ChoiceSelect)[0], 'category filter').vm.$emit(
      'update:modelValue',
      'event',
    )
    expect(wrapper.text()).toContain('No matching records')
    const next = activityItem()
    next.work_item_id = '00000000-0000-4000-8000-000000000321'
    await wrapper.setProps({ item: next })
    expect(wrapper.findAll('li')).toHaveLength(3)
    present(wrapper.findAllComponents(ChoiceSelect)[1], 'author filter').vm.$emit(
      'update:modelValue',
      'B',
    )
    await wrapper.vm.$nextTick()
    expect(wrapper.findAll('li')).toHaveLength(1)
    expect(wrapper.get('li').text()).toContain('needle in detail')
    await wrapper.setProps({ item: workItemFixture('Empty', 1) })
    expect(wrapper.text()).toContain(messages.en.workItem.noActivity)
    wrapper.unmount()
  })

  it('says a mark and a link in words, finds them by those words and by the record', async () => {
    const item = activityItem()
    item.comments = [root(5436, { body: 'Export claims' })]
    item.events = [
      {
        action: 'comment_resolved',
        author: 'A',
        at: '2026-10-23T12:00:00Z',
        detail: '5436: later',
        identity: unproved,
      },
      {
        action: 'linked',
        author: 'A',
        at: '2026-10-23T11:30:00Z',
        detail: 'blocks from MAIN-8',
        identity: unproved,
      },
    ]
    item.refs = []
    const wrapper = mount(InspectorActivity, { props: { item }, global: { plugins: plugins() } })
    const rows = () => wrapper.findAll('.entry-detail').map((entry) => entry.text())
    expect(rows()).toEqual(['Thread “Export claims” · decision: later', 'Blocked by MAIN-8'])
    await wrapper.getComponent(VTextInput).setValue('Export claims')
    expect(rows()).toEqual(['Thread “Export claims” · decision: later'])
    await wrapper.getComponent(VTextInput).setValue('5436')
    expect(wrapper.findAll('li')).toHaveLength(1)
    wrapper.unmount()
  })

  it('names a transition’s state as the card’s workflow and the owner’s choice have it', async () => {
    const item = activityItem()
    item.events = [
      {
        action: 'transitioned',
        author: 'A',
        at: '2026-10-23T12:00:00Z',
        detail: 'dev: started',
        identity: unproved,
      },
    ]
    item.refs = []
    const wrapper = mount(InspectorActivity, {
      props: { item, workflow: boardWorkflow },
      global: { plugins: plugins() },
    })
    const row = () => wrapper.get('.entry-detail').text()
    expect(row()).toBe('In progress: started')
    useSettingsStore().settings.stateNames = 'workflow'
    await wrapper.vm.$nextTick()
    expect(row()).toBe('Dev: started')
    // The record stays searchable by the key it holds.
    await wrapper.getComponent(VTextInput).setValue('dev: started')
    expect(wrapper.findAll('li')).toHaveLength(1)
    wrapper.unmount()
  })

  it('renders unknown action and timestamp honestly and shows the recorded detail on the row', () => {
    const item = activityItem()
    item.events = [
      { action: 'future_action', at: 'unknown timestamp', author: 'A', detail: 'retained' },
    ] as unknown as WorkItem['events']
    item.refs = []
    const wrapper = mount(InspectorActivity, { props: { item }, global: { plugins: plugins() } })
    expect(wrapper.text()).toContain('System event: future_action')
    expect(wrapper.text()).toContain('Unknown date')
    expect(wrapper.text()).toContain('unknown timestamp')
    // The substance is the row's second line, not hidden behind a disclosure.
    expect(wrapper.findComponent(VDisclosure).exists()).toBe(false)
    expect(wrapper.get('li .entry-detail').text()).toBe('retained')
    expect(wrapper.get('li > .entry-line').text()).toContain('System event: future_action')
    wrapper.unmount()
  })

  // A permanent explanation is not placed: History and Executions open with what they hold
  // and the controls that filter it, never a paragraph saying what the search searches.
  it('opens History and Executions with their records, not a paragraph about them', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 200 })),
    )
    const activity = mount(InspectorActivity, {
      props: { item: activityItem() },
      global: { plugins: plugins() },
    })
    expect(textBefore(activity.element, activity.findComponent(HistoryFilterBar).element)).toBe('')
    expect(activity.text()).not.toContain('Searches only')
    activity.unmount()

    const attempt = present(validateHistory(executionHistory).executions[0], 'execution')
    const executions = mount(InspectorExecution, {
      props: {
        identity: 'item-a',
        busy: false,
        error: '',
        executions: [attempt],
        loading: false,
        writable: true,
      },
      global: { plugins: plugins() },
    })
    // Only the heading and the actions come before the records' filter.
    expect(executions.get('h3').text()).toBe('Executions')
    expect(textBefore(executions.element, executions.findComponent(HistoryFilterBar).element)).toBe(
      executions.get('h3').text() + executions.get('.execution-actions').text(),
    )
    expect(executions.text()).not.toContain('Searches only')
    expect(executions.text()).not.toContain('Every attempt at this item')
    executions.unmount()
  })

  it('filters execution records while retaining launch, stop, session and error behavior', async () => {
    // Its session's button asks the server where it would open.
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 200 })),
    )
    const attempt = present(validateHistory(executionHistory).executions[0], 'execution')
    attempt.presence = 'live'
    const wrapper = mount(InspectorExecution, {
      props: {
        identity: 'item-a',
        busy: false,
        error: '',
        executions: [attempt],
        loading: false,
        writable: true,
      },
      global: { plugins: plugins() },
    })
    await wrapper
      .getComponent(VTextInput)
      .setValue(present(attempt.sessions[0], 'session').session_id)
    expect(wrapper.findAll('.attempt')).toHaveLength(1)
    const action = wrapper.getComponent(OpenAction)
    expect(action.props('session')).toBe(present(attempt.sessions[0], 'session').session_id)
    expect(action.props('family')).toBe('claude')
    await wrapper.getComponent(VTextInput).setValue('absent')
    expect(wrapper.text()).toContain('No matching records')
    expect(
      wrapper.findAll('button').some((button) => button.text() === messages.en.execution.stop),
    ).toBe(true)
    await wrapper.setProps({ identity: 'item-b' })
    expect(wrapper.findAll('.attempt')).toHaveLength(1)
    const other = {
      ...attempt,
      execution_id: 'other-attempt',
      status: 'failed' as const,
      client_family: 'other-client',
      presence: 'terminal' as const,
    }
    await wrapper.setProps({ executions: [attempt, other] })
    present(wrapper.findAllComponents(ChoiceSelect)[0], 'status filter').vm.$emit(
      'update:modelValue',
      'failed',
    )
    await wrapper.vm.$nextTick()
    expect(wrapper.findAll('.attempt')).toHaveLength(1)
    expect(wrapper.get('.attempt').text()).toContain('other-client')
    present(wrapper.findAllComponents(ChoiceSelect)[1], 'client filter').vm.$emit(
      'update:modelValue',
      attempt.client_family,
    )
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('No matching records')
    await wrapper.setProps({ loading: true })
    // A first read holds the records back behind a line whose word waits for the delay.
    expect(wrapper.get('section.executions > p.quiet').text()).toBe('')
    expect(wrapper.get('section.executions').attributes('aria-busy')).toBe('true')
    expect(wrapper.findAll('.attempt')).toHaveLength(0)
    await wrapper.setProps({ loading: false, error: 'Unavailable record', writable: false })
    expect(wrapper.get('[role="alert"]').text()).toBe('Unavailable record')
    expect(wrapper.find('.execution-actions').exists()).toBe(false)
    wrapper.unmount()
  })

  it('says where Stop was pressed when the stop was refused or is not confirmed, and nothing more when it ended', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 200 })),
    )
    const history = validateHistory(executionHistory)
    const attempt = present(history.executions[0], 'execution')
    const live = { ...history, executions: [{ ...attempt, presence: 'live' as const }] }
    const ended = { ...history, executions: [{ ...attempt, presence: 'terminal' as const }] }
    vi.mocked(fetchExecutionHistory).mockResolvedValue(live)
    const token = ref(0)
    const item = ref('MAIN-12')
    const Host = defineComponent({
      setup() {
        const { running, submitStop } = useInspectorExecution({
          busy: ref(false),
          changed: async () => {},
          offered: () => true,
          readFor: () => `${item.value}:${token.value}`,
          reference: () => item.value,
        })
        return () =>
          h(InspectorExecution, {
            busy: false,
            error: '',
            executions: running.executions.value,
            loading: false,
            stopNotice: running.stopNotice.value,
            writable: true,
            onStop: submitStop,
          })
      },
    })
    const wrapper = mount(Host, { global: { plugins: plugins() } })
    await flushPromises()
    const notice = () => wrapper.find('[role="alert"]')
    async function pressStop(answer: LaunchStopped | LaunchRefused) {
      vi.mocked(stopLaunch).mockResolvedValueOnce(answer)
      const stop = wrapper
        .findAll('button')
        .filter((button) => button.text() === messages.en.execution.stop)
      expect(stop).toHaveLength(1)
      await present(stop[0], 'the Stop button').trigger('click')
      await flushPromises()
    }

    await pressStop({ reference: 'MAIN-12', stopped: false, exit_code: null, tree: false })
    expect(notice().text()).toBe(
      'The stop is not confirmed: the launch is still being watched, and you can stop it again.',
    )
    await pressStop({ error: 'launch_refused', message: 'work item MAIN-12 is being stopped' })
    expect(notice().text()).toBe('The stop was refused: work item MAIN-12 is being stopped')
    // A stop that ended the launch, or found it ended, says nothing beside the record.
    await pressStop({ reference: 'MAIN-12', stopped: true, exit_code: -9, tree: true })
    expect(notice().exists()).toBe(false)
    await pressStop({ reference: 'MAIN-12', stopped: false, exit_code: 0 })
    expect(notice().exists()).toBe(false)

    // An unconfirmed stop whose launch then ends no longer says it is being watched.
    const failed = { reference: 'MAIN-12', stopped: false, exit_code: null, failed: true }
    await pressStop({ ...failed, tree: false })
    expect(notice().exists()).toBe(true)
    vi.mocked(fetchExecutionHistory).mockResolvedValue(ended)
    token.value += 1
    await flushPromises()
    expect(notice().exists()).toBe(false)

    // An answer that lands after the card moved to another item says nothing there.
    vi.mocked(fetchExecutionHistory).mockResolvedValue(live)
    token.value += 1
    await flushPromises()
    let answer!: (stopped: LaunchStopped) => void
    vi.mocked(stopLaunch).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    await present(
      wrapper.findAll('button').find((button) => button.text() === messages.en.execution.stop),
      'the Stop button',
    ).trigger('click')
    item.value = 'MAIN-13'
    token.value += 1
    await flushPromises()
    answer({ ...failed, tree: false })
    await flushPromises()
    expect(notice().exists()).toBe(false)
    wrapper.unmount()
  })
})
