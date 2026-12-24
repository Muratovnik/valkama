import { defineComponent, h, ref } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import { useComposerWorkflow } from '@/features/work-item-compose/useComposerWorkflow.ts'

import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { fetchSpaceFrame, validateSpaceFrame } from '@/shared/api/spaceFrameApi.ts'
import type { SpaceFrame } from '@/shared/api/spaceFrameApi.ts'

import { planningReadModel } from '../browser/planningFixtures.ts'
import { deferred } from '../fixtures/workItem.ts'
import { spaceFrameOf } from '../support/spaceFrame.ts'

const frame = () => validateSpaceFrame(spaceFrameOf(structuredClone(planningReadModel)))
const initialDestination = (): PlanningSpaceRef => ({
  data_scope_id: 'one',
  space_key: 'MAIN',
})

function workflowView(target: () => PlanningSpaceRef | null, failed: (reason: unknown) => void) {
  return mount(
    defineComponent({
      setup: () => useComposerWorkflow(target, failed),
      render: () => h('div'),
    }),
  )
}

vi.mock('@/shared/api/spaceFrameApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/spaceFrameApi.ts')>()),
  fetchSpaceFrame: vi.fn(),
}))

it('keeps the destination bound to store despite equal keys and a late response', async () => {
  const first = deferred<SpaceFrame>()
  vi.mocked(fetchSpaceFrame)
    .mockReset()
    .mockReturnValueOnce(first.promise)
    .mockResolvedValue(frame())
  const destination = ref<PlanningSpaceRef | null>(initialDestination())
  const failed = vi.fn()
  const target = () => destination.value
  const view = workflowView(target, failed)
  destination.value = { data_scope_id: 'two', space_key: 'MAIN' }
  await flushPromises()
  expect(fetchSpaceFrame).toHaveBeenCalledTimes(2)
  expect(fetchSpaceFrame).toHaveBeenLastCalledWith(destination.value)
  expect(view.vm.workflow).toEqual(planningReadModel.workflow)
  first.resolve({ ...frame(), workflow: { ...frame().workflow, name: 'Of the first space' } })
  await flushPromises()
  expect(view.vm.workflow).toEqual(planningReadModel.workflow)
  destination.value = null
  await flushPromises()
  expect(view.vm.workflow).toBeNull()
  expect(failed).not.toHaveBeenCalled()
  view.unmount()
})

it('rereads the same destination after a failure without an automatic retry loop', async () => {
  const failure = new Error('offline')
  vi.mocked(fetchSpaceFrame).mockReset().mockRejectedValueOnce(failure).mockResolvedValue(frame())
  const failed = vi.fn()
  const view = workflowView(initialDestination, failed)
  await flushPromises()
  expect(failed).toHaveBeenCalledWith(failure)
  expect(view.vm.workflow).toBeNull()
  expect(fetchSpaceFrame).toHaveBeenCalledOnce()
  view.vm.retry()
  await flushPromises()
  expect(fetchSpaceFrame).toHaveBeenCalledTimes(2)
  expect(view.vm.workflow).toEqual(planningReadModel.workflow)
  view.unmount()
})
