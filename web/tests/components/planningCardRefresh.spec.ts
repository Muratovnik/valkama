import { createPinia } from 'pinia'
import { effectScope, nextTick, ref, shallowReactive } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import PlanningModuleSurface from '@/pages/planning/PlanningModuleSurface.vue'

import { watchInspectorRefresh } from '@/widgets/work-item-inspector/utils/watchInspectorRefresh.ts'

import { fetchInputRequests } from '@/shared/api/inputRequestApi.ts'
import { fetchPlanning, fetchWorkItem, subscribePlanning } from '@/shared/api/planningApi.ts'
import { validateReadModel, validateWorkItemRecord } from '@/shared/api/planningModel.ts'
import type { PlanningReadModel, WorkItem, WorkItemRow } from '@/shared/api/planningModel.ts'
import { planningSpaceEntity, planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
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

type Fixture = { board: PlanningReadModel; item: WorkItem; other: WorkItemRow; row: WorkItemRow }
async function openCard(prepare?: (fixture: Fixture) => void) {
  serveWrites({})
  vi.mocked(fetchInputRequests).mockResolvedValue(requestList([]))
  const board = validateReadModel(structuredClone(planningReadModel))
  board.links = []
  const [row, other] = board.work_items
  if (!row || !other) throw new Error('Expected both items')
  const item = validateWorkItemRecord({
    ...workItem,
    links: [],
    checklist: workItem.checklist.map((step) => ({
      ...step,
      executor: {
        session: null,
        agent: null,
        opened_in: '',
        opened_host: '',
        family: '',
        state: 'none',
      },
    })),
  })
  prepare?.({ board, item, row, other })
  vi.mocked(fetchPlanning).mockResolvedValue(structuredClone(board))
  vi.mocked(fetchWorkItem).mockResolvedValue(item)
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
        PlanningWorkspace: {
          template: '<div/>',
          data: () => ({ visit: { cardPlace: () => ({ neighbours: null }), shown() {} } }),
        },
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
  if (!stream) throw new Error('Expected the space stream')
  return { wrapper, board, stream, row, other, item }
}

describe('open card reads', () => {
  useInspectorHarness()
  it('keeps the first card read when the space mounts beside it', async () => {
    const card = shallowReactive<Parameters<typeof watchInspectorRefresh>[0]>({
      projectId: '',
      reference: workItem.reference,
      resourceRef: planningSpaceEntity(spaceRef),
      refreshToken: 0,
      writable: false,
    })
    const load = vi.fn(async () => {})
    const scope = effectScope()
    try {
      scope.run(() =>
        watchInspectorRefresh(card, ref(false), {
          load,
          ready: () => null,
          refreshQuestions: vi.fn(),
        }),
      )
      expect(load).toHaveBeenCalledOnce()
      card.forcedRead = 0
      await nextTick()
      expect(load).toHaveBeenCalledOnce()
      card.forcedRead = 1
      await nextTick()
      expect(load).toHaveBeenCalledTimes(2)
    } finally {
      scope.stop()
    }
  })

  it('ignores executor details absent from the board but preserves step order and count', async () => {
    const { wrapper, board, row, other, stream } = await openCard(({ row, item }) => {
      const step = row.checklist[0]
      if (!step) throw new Error('Expected a first step')
      const second = { ...step, id: 'b71ef906-e9f2-4cfd-a37a-cd6bea622596', text: 'Second step' }
      row.checklist.push(second)
      item.checklist.push(second)
    })
    other.revision++
    stream.snapshot(structuredClone(board))
    await flushPromises()
    expect(fetchWorkItem).toHaveBeenCalledOnce()
    row.checklist.reverse()
    stream.snapshot(structuredClone(board))
    await flushPromises()
    expect(fetchWorkItem).toHaveBeenCalledTimes(2)
    row.checklist.pop()
    stream.snapshot(structuredClone(board))
    await flushPromises()
    expect(fetchWorkItem).toHaveBeenCalledTimes(3)
    wrapper.unmount()
  })
  it('keeps the manual refresh when an unrelated stream frame wins the space read', async () => {
    const { wrapper, board, other, stream } = await openCard()
    let finish!: (board: PlanningReadModel) => void
    vi.mocked(fetchPlanning).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    const refresh = wrapper.vm.refresh()
    other.revision++
    stream.snapshot(structuredClone(board))
    await flushPromises()
    finish(board)
    await refresh
    await flushPromises()
    expect(fetchWorkItem).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })
  it.each([true, false])(
    'refreshes a mention from another item (existing quote %s)',
    async (existing) => {
      const mention = {
        from: planningReadModel.work_items[1]?.reference ?? null,
        quote: 'Original words',
        in: 'description' as const,
        comment_id: null,
        at: workItem.created_at,
        author: 'Sam',
        by_person: true,
      }
      const { wrapper, board, stream, other, item } = await openCard(({ item, row }) => {
        if (existing) item.mentions = [mention]
        else {
          item.open = false
          row.open = false
        }
      })
      if (existing) expect(wrapper.text()).toContain('Original words')
      else other.comment_count++
      other.revision++
      vi.mocked(fetchWorkItem).mockResolvedValue({
        ...item,
        mentions: [
          {
            ...mention,
            quote: 'New words',
            in: existing ? 'description' : 'comment',
            comment_id: existing ? null : 7,
          },
        ],
      })
      stream.snapshot(structuredClone(board))
      await flushPromises()
      expect(wrapper.text()).toContain('New words')
      wrapper.unmount()
    },
  )

  it('updates goal participants when only a step holder leaves', async () => {
    const { wrapper, board, stream, item } = await openCard(({ board, item, row, other }) => {
      const goal = { kind: 'goal', state: null, container_state: 'in_progress' } as const
      Object.assign(item, goal)
      Object.assign(row, goal)
      other.parent_id = row.work_item_id
      other.checklist = structuredClone(workItem.checklist)
      board.live_work = { [other.work_item_id]: { state: 'working' } }
      item.participants = [
        {
          session: 'worker',
          label: 'Sam',
          client: 'client',
          last_seen: item.updated_at,
          follows: false,
          holds: [other.reference],
        },
      ]
    })
    board.live_work = {}
    vi.mocked(fetchWorkItem).mockResolvedValue({ ...item, participants: [] })
    stream.snapshot(structuredClone(board))
    await flushPromises()
    expect(wrapper.getComponent({ name: 'InspectorFacts' }).props('item')).toMatchObject({
      participants: [],
    })
    wrapper.unmount()
  })

  it('honours a newer title even when the board echoes the revision just saved', async () => {
    const { wrapper, board, row, item } = await openCard()
    serveWrites({
      '/api/planning/work-item/update': () => {
        row.revision++
        row.labels = ['review']
        const saved = { ...item, revision: row.revision, labels: row.labels }
        row.title = 'Renamed while loading'
        vi.mocked(fetchWorkItem)
          .mockResolvedValueOnce(saved)
          .mockResolvedValue({ ...saved, title: row.title })
        vi.mocked(fetchPlanning).mockResolvedValue(structuredClone(board))
        return json(saved)
      },
    })
    wrapper.getComponent({ name: 'InspectorFacts' }).vm.$emit('fact', { labels: ['review'] })
    await flushPromises()
    expect(wrapper.getComponent({ name: 'InspectorFacts' }).props('item')).toMatchObject({
      title: row.title,
    })
    wrapper.unmount()
  })
  it.each([false, true])(
    'reads the saved record once and ignores an unrelated change (stream first %s)',
    async (streamFirst) => {
      const { wrapper, board, stream, row, other, item } = await openCard()
      serveWrites({
        '/api/planning/work-item/update': () => {
          row.revision++
          row.labels = ['review']
          const saved = { ...item, revision: row.revision, labels: row.labels }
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
