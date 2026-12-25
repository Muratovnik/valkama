import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import WorkItemComposer from '@/features/work-item-compose/WorkItemComposer.vue'

import { createWorkItem, CutoverPendingError } from '@/shared/api/planningApi.ts'
import { validateWorkItemRecord } from '@/shared/api/planningModel.ts'
import { messages } from '@/shared/i18n/index.ts'

import { planningReadModel, workItem } from '../browser/planningFixtures.ts'
import { deferred } from '../fixtures/workItem.ts'

vi.mock(import('@/shared/api/planningApi.ts'), async (original) => ({
  ...(await original()),
  createWorkItem: vi.fn(),
}))

const mounted: ReturnType<typeof mount>[] = []
function mountComposer() {
  const wrapper = mount(WorkItemComposer, {
    attachTo: document.body,
    props: {
      open: true,
      space: workItem.planning_space_id,
      spaceKey: 'MAIN',
      workflow: planningReadModel.workflow,
      externalWorkflow: planningReadModel.workflow,
      items: [],
    },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', messages })],
      stubs: { OverlayHost: { template: '<div><slot /></div>' } },
    },
  })
  mounted.push(wrapper)
  return wrapper
}

beforeEach(() => {
  vi.mocked(createWorkItem).mockReset()
  vi.mocked(createWorkItem).mockResolvedValue(validateWorkItemRecord(workItem))
})
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

describe('the draft that sent a write', () => {
  it.each(['confirmed', 'refused'] as const)(
    'ignores an old %s answer while a second draft is sending',
    async (outcome) => {
      const first = deferred<ReturnType<typeof validateWorkItemRecord>>()
      const second = deferred<ReturnType<typeof validateWorkItemRecord>>()
      vi.mocked(createWorkItem)
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise)
      const wrapper = mountComposer()
      const title = wrapper.get<HTMLTextAreaElement>('textarea.wraps')
      const form = wrapper.get('form')

      await title.setValue('First draft')
      await form.trigger('submit')
      await wrapper.setProps({ open: false, space: 'OTHER' })
      await wrapper.setProps({ open: true })
      await title.setValue('Second draft')
      await form.trigger('submit')

      if (outcome === 'confirmed') first.resolve(validateWorkItemRecord(workItem))
      else first.reject(new CutoverPendingError('The store is waiting for cutover'))
      await flushPromises()

      expect(wrapper.emitted('created')).toBeUndefined()
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
      expect(title.element.value).toBe('Second draft')
      expect(form.attributes('aria-busy')).toBe('true')
      const sent = vi.mocked(createWorkItem).mock.calls.map(([packet]) => packet)
      expect(sent.map((packet) => packet.title)).toEqual(['First draft', 'Second draft'])
      expect(sent[1]?.intent_id).not.toBe(sent[0]?.intent_id)

      second.resolve(validateWorkItemRecord(workItem))
      await flushPromises()
      expect(wrapper.emitted('created')).toEqual([[workItem.reference]])
    },
  )

  it('finds the original write on reopen without creating a second task', async () => {
    vi.mocked(createWorkItem).mockRejectedValueOnce(new Error('Lost response'))
    const wrapper = mountComposer()
    await wrapper.get<HTMLTextAreaElement>('textarea.wraps').setValue('Check the import')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    await wrapper.get('form').trigger('submit')
    expect(createWorkItem).toHaveBeenCalledTimes(1)
    const [original] = vi.mocked(createWorkItem).mock.calls[0]
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Check submission')
      ?.trigger('click')
    await flushPromises()
    expect(createWorkItem).toHaveBeenCalledTimes(2)
    expect(createWorkItem).toHaveBeenLastCalledWith(original, 'check')
    expect(wrapper.emitted('created')).toEqual([[workItem.reference]])
  })

  it('lets the operator check after the confirmation window expires', async () => {
    vi.useFakeTimers()
    try {
      const answer = deferred<ReturnType<typeof validateWorkItemRecord>>()
      vi.mocked(createWorkItem).mockReturnValueOnce(answer.promise)
      const wrapper = mountComposer()
      const title = wrapper.get<HTMLTextAreaElement>('textarea.wraps')
      const form = wrapper.get('form')
      await title.setValue('Check the import')
      await form.trigger('submit')
      await vi.advanceTimersByTimeAsync(30_000)

      expect(wrapper.get('[role="alert"]').text()).toContain('The result is unknown')
      expect(title.element.value).toBe('Check the import')
      expect(form.attributes('aria-busy')).toBeUndefined()
      await form.trigger('submit')
      expect(createWorkItem).toHaveBeenCalledTimes(1)

      answer.resolve(validateWorkItemRecord(workItem))
      await flushPromises()
      expect(wrapper.emitted('created')).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })
})
