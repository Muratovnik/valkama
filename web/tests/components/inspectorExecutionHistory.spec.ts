import { defineComponent, h, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import InspectorExecution from '@/widgets/work-item-inspector/components/InspectorExecution.vue'
import { useInspectorExecution } from '@/widgets/work-item-inspector/utils/useInspectorExecution.ts'

import OpenAction from '@/features/session-open/OpenAction.vue'

import { fetchExecutionHistory, stopLaunch } from '@/shared/api/executionApi.ts'
import { validateHistory } from '@/shared/api/executionModel.ts'
import { i18n, messages } from '@/shared/i18n/index.ts'
import type { LaunchRefused, LaunchStopped } from '@/shared/types/launch.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

import { executionHistory } from '../browser/executionFixtures.ts'
import { present } from '../support/present.ts'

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
      messages,
      datetimeFormats: { en: i18n.global.getDateTimeFormat('en') },
    }),
  ]
}

describe('recorded executions', () => {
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
            error: running.error.value,
            executions: running.executions.value,
            historyStale: running.historyStale.value,
            loading: running.loading.value,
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

    vi.mocked(fetchExecutionHistory).mockRejectedValueOnce(new Error('history unavailable'))
    await pressStop({
      error: 'launch_refused',
      message: 'the selected attempt is no longer current',
    })
    expect(stopLaunch).toHaveBeenLastCalledWith('MAIN-12', attempt.execution_id)
    expect(wrapper.findAll('[role="alert"]').map((alert) => alert.text())).toEqual([
      'The stop was refused: the selected attempt is no longer current',
      messages.en.execution.historyStale,
    ])
    expect(wrapper.findAll('.attempt')).toHaveLength(1)

    const replacement = {
      ...live,
      executions: [{ ...attempt, execution_id: 'exec-new', presence: 'live' as const }],
    }
    vi.mocked(fetchExecutionHistory).mockResolvedValueOnce(replacement)
    token.value += 1
    await flushPromises()
    expect(wrapper.findAll('[role="alert"]').map((alert) => alert.text())).toEqual([
      'The stop was refused: the selected attempt is no longer current',
    ])
    // A stop that ended the launch, or found it ended, says nothing beside the record.
    await pressStop({ reference: 'MAIN-12', stopped: true, exit_code: -9, tree: true })
    expect(stopLaunch).toHaveBeenLastCalledWith('MAIN-12', 'exec-new')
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
