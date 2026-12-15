import { defineComponent, h, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useInspectorExecution } from '@/widgets/work-item-inspector/utils/useInspectorExecution.ts'

import { fetchExecutionHistory, stopLaunch } from '@/shared/api/executionApi.ts'
import { validateHistory } from '@/shared/api/executionModel.ts'
import { messages } from '@/shared/i18n/index.ts'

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
    }),
  ]
}

async function openHistory() {
  const history = validateHistory(executionHistory)
  const attempt = present(history.executions[0], 'execution')
  const live = { ...history, executions: [{ ...attempt, presence: 'live' as const }] }
  vi.mocked(fetchExecutionHistory).mockReset().mockResolvedValue(live)
  vi.mocked(stopLaunch).mockReset()
  const busy = ref(false)
  const Host = defineComponent({
    setup() {
      const { running, submitStop } = useInspectorExecution({
        busy,
        changed: async () => {},
        offered: () => true,
        readFor: () => history.work_item,
        reference: () => history.work_item,
      })
      return { running, submitStop }
    },
    render() {
      return h('div')
    },
  })
  const wrapper = mount(Host, { global: { plugins: plugins() } })
  await flushPromises()
  return {
    wrapper,
    running: wrapper.vm.running,
    submitStop: wrapper.vm.submitStop,
    busy,
    attempt,
    history,
  }
}

describe('recorded executions', () => {
  it('keeps the stop locked until a status read succeeds, with no second write', async () => {
    const { wrapper, running, submitStop, busy, attempt, history } = await openHistory()
    vi.mocked(stopLaunch).mockRejectedValueOnce(new Error('network down'))
    try {
      submitStop(attempt.execution_id)
      submitStop(attempt.execution_id)
      await flushPromises()
      expect(busy.value).toBe(false)
      expect(running.stopUnknown.value).toBe(true)
      expect(running.stopNotice.value).toContain('Check the status')
      submitStop(attempt.execution_id)
      expect(stopLaunch).toHaveBeenCalledTimes(1)
      vi.mocked(fetchExecutionHistory).mockRejectedValueOnce(new Error('offline'))
      await running.checkHistory()
      expect(running.stopUnknown.value).toBe(true)
      expect(running.historyStale.value).toBe(true)
      vi.mocked(fetchExecutionHistory).mockResolvedValueOnce({
        ...history,
        executions: [{ ...attempt, presence: 'terminal' }],
      })
      await running.checkHistory()
      expect(running.stopUnknown.value).toBe(false)
      expect(running.stopNotice.value).toBe('')
      submitStop(attempt.execution_id)
      expect(stopLaunch).toHaveBeenCalledTimes(1)
    } finally {
      wrapper.unmount()
    }
  })

  it('keeps the stop locked while an ended process is waiting for its history record', async () => {
    const { wrapper, running, submitStop, attempt, history } = await openHistory()
    try {
      vi.mocked(stopLaunch).mockResolvedValueOnce({
        reference: history.work_item,
        execution_id: attempt.execution_id,
        stopped: true,
        pending: true,
        exit_code: -9,
      })
      submitStop(attempt.execution_id)
      await flushPromises()
      expect(running.stopUnknown.value).toBe(true)
      expect(running.stopNotice.value).toContain('record is still being updated')
      await running.checkHistory()
      submitStop(attempt.execution_id)
      expect(stopLaunch).toHaveBeenCalledTimes(1)
      vi.mocked(fetchExecutionHistory).mockResolvedValueOnce({
        ...history,
        executions: [{ ...attempt, presence: 'terminal' }],
      })
      await running.checkHistory()
      expect(running.stopNotice.value).toBe('')
    } finally {
      wrapper.unmount()
    }
  })

  it('ignores a late response to a timed out write and accepts a retry only for the refreshed live attempt', async () => {
    const { wrapper, running, submitStop, attempt, busy, history } = await openHistory()
    vi.useFakeTimers()
    try {
      let confirm!: (result: { exit_code: number; reference: string; stopped: boolean }) => void
      vi.mocked(stopLaunch).mockReturnValueOnce(
        new Promise((resolve) => {
          confirm = resolve
        }),
      )
      submitStop(attempt.execution_id)
      await vi.advanceTimersByTimeAsync(30_001)
      expect(busy.value).toBe(false)
      expect(running.stopUnknown.value).toBe(true)
      confirm({ reference: history.work_item, stopped: true, exit_code: 0 })
      await vi.advanceTimersByTimeAsync(1)
      expect(running.stopUnknown.value).toBe(true)
      await running.checkHistory()
      expect(running.stopUnknown.value).toBe(false)
      vi.mocked(stopLaunch).mockResolvedValueOnce({
        reference: history.work_item,
        stopped: false,
        exit_code: null,
      })
      submitStop(attempt.execution_id)
      expect(stopLaunch).toHaveBeenCalledTimes(2)
    } finally {
      wrapper.unmount()
      vi.useRealTimers()
    }
  })
})
