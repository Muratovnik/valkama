import { createPinia } from 'pinia'

import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import PlanningModuleSurface from '@/pages/planning/PlanningModuleSurface.vue'

import { fetchInputRequests } from '@/shared/api/inputRequestApi.ts'
import { fetchPlanning, fetchWorkItem, subscribePlanning } from '@/shared/api/planningApi.ts'
import { validateReadModel } from '@/shared/api/planningModel.ts'
import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import {
  dataScopeId,
  planningReadModel,
  spaceRef,
  spaceScope,
  workItem,
  workItemRef,
} from '../browser/planningFixtures.ts'
import { requestList } from '../support/inputRequests.ts'
import {
  drawerFrameStub,
  json,
  serveWrites,
  useInspectorHarness,
} from '../support/inspectorHarness.ts'

vi.mock('@/shared/api/inputRequestApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/inputRequestApi.ts')>()),
  fetchInputRequests: vi.fn(),
}))
vi.mock('@/shared/api/planningChainApi.ts', async () => {
  const { noChainModule } = await import('../support/noChain.ts')
  return noChainModule()
})
vi.mock('@/shared/api/executionApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/executionApi.ts')>()),
  fetchExecutionHistory: vi.fn(),
}))
vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  fetchPlanning: vi.fn(),
  subscribePlanning: vi.fn(() => vi.fn()),
  fetchWorkItem: vi.fn(),
}))
vi.mock('@/pages/planning/utils/inspectorView.ts', async (load) => {
  const { default: WorkItemInspector } =
    await import('@/widgets/work-item-inspector/components/WorkItemInspector.vue')
  return {
    ...(await load<typeof import('@/pages/planning/utils/inspectorView.ts')>()),
    WorkItemInspector,
  }
})

async function openCard() {
  serveWrites({})
  vi.mocked(fetchInputRequests).mockResolvedValue(requestList([]))
  const board = validateReadModel(structuredClone(planningReadModel))
  board.links = []
  vi.mocked(fetchPlanning).mockResolvedValue(structuredClone(board))
  vi.mocked(fetchWorkItem).mockResolvedValue({ ...workItem, links: [] })
  const wrapper = mount(PlanningModuleSurface, {
    props: {
      context: {
        primary: { data_scope_id: dataScopeId, is_writable: true },
        ui_prefs: null,
        spaces: [
          {
            ...spaceRef,
            name: 'Example',
            default_project: null,
            projects: [],
            other_space_projects: [],
          },
        ],
      },
      primaryWriteScopeId: dataScopeId,
      stateBytes: 2048,
      scope: spaceScope,
      route: {
        module_id: 'planning',
        scope: spaceScope,
        entity: planningWorkItemEntity(workItemRef),
      },
    },
    global: {
      plugins: [createPinia(), createAppI18n('en')],
      stubs: {
        PlanningWorkspace: { template: '<div/>', methods: { neighbours: () => null } },
        PlanningCardDrawer: { template: '<div><slot/></div>' },
        DrawerFrame: drawerFrameStub,
        InspectorExecution: true,
        InspectorMemory: true,
        LaunchDialog: true,
        VIcon: true,
      },
    },
  })
  await flushPromises()
  expect(fetchWorkItem).toHaveBeenCalledOnce()
  const stream = vi.mocked(subscribePlanning).mock.calls.at(-1)?.[1]
  const [row, other] = board.work_items
  if (!stream || !row || !other) throw new Error('Expected the space stream and both items')
  return { wrapper, board, stream, row, other }
}

describe('open card reads', () => {
  useInspectorHarness()
  it.each([false, true])(
    'reads the saved record once and ignores an unrelated change (stream first %s)',
    async (streamFirst) => {
      const { wrapper, board, stream, row, other } = await openCard()
      serveWrites({
        '/api/planning/work-item/update': () => {
          row.revision++
          row.labels = ['review']
          const saved = { ...workItem, links: [], revision: row.revision, labels: row.labels }
          vi.mocked(fetchWorkItem).mockResolvedValue(saved)
          vi.mocked(fetchPlanning).mockResolvedValue(structuredClone(board))
          if (streamFirst) stream.snapshot(structuredClone(board))
          return json(saved)
        },
      })
      wrapper.getComponent({ name: 'InspectorFacts' }).vm.$emit('fact', { labels: ['review'] })
      await flushPromises()
      expect(wrapper.getComponent({ name: 'InspectorFacts' }).props('item')).toMatchObject({
        labels: ['review'],
      })
      const afterSave = vi.mocked(fetchWorkItem).mock.calls.length
      vi.mocked(fetchInputRequests).mockClear()
      other.revision++
      stream.snapshot(structuredClone(board))
      await flushPromises()
      expect([afterSave, vi.mocked(fetchWorkItem).mock.calls.length]).toEqual([2, 2])
      expect(fetchInputRequests).toHaveBeenCalledOnce()
      wrapper.unmount()
    },
  )
  it('reads new revisions, activity, links and their ends, and catches up on reconnect', async () => {
    const { wrapper, board, stream, row, other } = await openCard()
    const deliver = async (count: number) => {
      stream.snapshot(structuredClone(board))
      await flushPromises()
      expect(fetchWorkItem).toHaveBeenCalledTimes(count)
    }
    row.revision++
    vi.mocked(fetchWorkItem).mockResolvedValue({
      ...workItem,
      revision: row.revision,
      description: 'Updated description',
    })
    await deliver(2)
    expect(wrapper.text()).toContain('Updated description')
    row.comment_count++
    await deliver(3)
    row.timing = { state_since: null, last_activity_at: '2025-01-02T03:04:05Z' }
    await deliver(4)
    board.links.push({ from: other.work_item_id, to: row.work_item_id, kind: 'blocks' })
    await deliver(5)
    other.title = 'Renamed blocker'
    await deliver(6)
    stream.connection('reconnecting')
    await deliver(7)
    wrapper.unmount()
  })
})
