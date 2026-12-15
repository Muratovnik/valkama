import { defineComponent, h, ref } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import { useComposerWorkflow } from '@/features/work-item-compose/useComposerWorkflow.ts'

import { fetchPlanning } from '@/shared/api/planningApi.ts'
import type { PlanningSpaceTarget } from '@/shared/api/planningApi.ts'
import { validateReadModel } from '@/shared/api/planningModel.ts'
import type { PlanningReadModel } from '@/shared/api/planningModel.ts'

import { planningReadModel } from '../browser/planningFixtures.ts'
import { deferred } from '../fixtures/workItem.ts'

const model = () => validateReadModel(structuredClone(planningReadModel))
const initialDestination = (): PlanningSpaceTarget => ({
  data_scope_id: 'one',
  space_key: 'MAIN',
  project: 'first',
})

function workflowView(target: () => PlanningSpaceTarget | null, failed: (reason: unknown) => void) {
  return mount(
    defineComponent({
      setup: () => useComposerWorkflow(target, failed),
      render: () => h('div'),
    }),
  )
}

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  fetchPlanning: vi.fn(),
}))

it('keeps the destination bound to store and project despite equal keys and a late response', async () => {
  const first = deferred<PlanningReadModel>()
  vi.mocked(fetchPlanning).mockReset().mockReturnValueOnce(first.promise).mockResolvedValue(model())
  const destination = ref<PlanningSpaceTarget | null>(initialDestination())
  const failed = vi.fn()
  const target = () => destination.value
  const view = workflowView(target, failed)
  destination.value = { data_scope_id: 'two', space_key: 'MAIN', project: 'second' }
  await flushPromises()
  expect(fetchPlanning).toHaveBeenCalledTimes(2)
  expect(fetchPlanning).toHaveBeenLastCalledWith(destination.value)
  expect(view.vm.workflow).toEqual(planningReadModel.workflow)
  first.resolve({ ...model(), workflow: null })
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
  vi.mocked(fetchPlanning).mockReset().mockRejectedValueOnce(failure).mockResolvedValue(model())
  const failed = vi.fn()
  const view = workflowView(initialDestination, failed)
  await flushPromises()
  expect(failed).toHaveBeenCalledWith(failure)
  expect(view.vm.workflow).toBeNull()
  expect(fetchPlanning).toHaveBeenCalledOnce()
  view.vm.retry()
  await flushPromises()
  expect(fetchPlanning).toHaveBeenCalledTimes(2)
  expect(view.vm.workflow).toEqual(planningReadModel.workflow)
  view.unmount()
})
