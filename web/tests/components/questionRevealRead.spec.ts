import { defineComponent, h } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import { useItemQuestions } from '@/features/input-requests/composables/useItemQuestions.ts'

import { fetchInputRequests } from '@/shared/api/inputRequestApi.ts'

import { deferred } from '../fixtures/workItem.ts'
import { answered, requestList, twoQuestions } from '../support/inputRequests.ts'

vi.mock('@/shared/api/inputRequestApi.ts', () => ({
  fetchInputRequests: vi.fn(),
  fetchInputRequest: vi.fn(),
}))

it.each(['already answered', 'newly asked'])(
  'does not consume an exact toast using a snapshot from before the click (%s)',
  async (mode) => {
    const [first, second] = twoQuestions()
    const earlierList = requestList(mode === 'already answered' ? [first, second] : [first])
    const currentList = requestList(
      mode === 'already answered' ? [first, answered(second)] : [first, second],
    )
    const oldRead = deferred<ReturnType<typeof requestList>>()
    vi.mocked(fetchInputRequests)
      .mockReset()
      .mockReturnValueOnce(oldRead.promise)
      .mockResolvedValue(currentList)
    let read!: ReturnType<typeof useItemQuestions>
    const wrapper = mount(
      defineComponent({
        setup() {
          read = useItemQuestions(
            () => first.target,
            () => 0,
          )
          return () => h('output', read.entries.value.map((entry) => entry.request.title).join(' '))
        },
      }),
    )
    try {
      await flushPromises()
      expect(fetchInputRequests).toHaveBeenCalledOnce()
      const reveal = read.readNow(second.request.request_id)
      oldRead.resolve(earlierList)
      const result = await reveal
      expect(result).toBe(mode === 'newly asked')
      expect(fetchInputRequests).toHaveBeenCalledTimes(2)
    } finally {
      wrapper.unmount()
    }
  },
)
