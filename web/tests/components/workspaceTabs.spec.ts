import { nextTick, ref, shallowRef } from 'vue'

import { describe, expect, it, vi } from 'vitest'

import { useWorkspaceTabs } from '@/app/composables/useWorkspaceTabs.ts'

import { OFFLINE_MODULE_FALLBACK } from '@/shared/api/platformModules.ts'
import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'

const space_ref = { data_scope_id: 'cf71134a-73d2-48f1-a72e-7976517a36e9', space_key: 'TEAM' }
const board: PlatformRoute = { module_id: 'planning', scope: { kind: 'space', space_ref } }
const item = { space_ref, reference: 'TEAM-8' }

function workspace() {
  const route = shallowRef(board)
  const write = vi.fn((next: PlatformRoute) => {
    route.value = next
  })
  const owner = OFFLINE_MODULE_FALLBACK.find((candidate) => candidate.module_id === 'planning')
  const tabs = useWorkspaceTabs({
    route,
    write,
    manifest: shallowRef(owner),
    ready: ref(true),
    translate: () => 'Work',
  })
  return { route, write, ...tabs }
}

describe('workspace destinations', () => {
  it('updates the same conversation and distinguishes equal titles from separate spaces', () => {
    const state = workspace()
    const first = { session_id: 'one' }
    state.openConversation(first, 'Folder', 'TEAM')
    const key = state.active.value
    state.openConversation({ session_id: 'two' }, 'Release', 'SIDE')
    state.openConversation(first, 'Release', 'TEAM')
    expect(state.active.value).toBe(key)
    const labels = () => state.tabs.value.slice(1).map((tab) => tab.label)
    expect(labels()).toEqual(['TEAM · Release', 'SIDE · Release'])
    state.openConversation(first, 'Triage', 'TEAM')
    expect(labels()).toEqual(['Triage', 'Release'])
  })

  it('distinguishes retained names when the live row has been replaced in the same space', () => {
    const state = workspace()
    state.openConversation({ session_id: 'history-00112233' }, 'Review', 'TEAM')
    state.openConversation({ session_id: 'recent-44556677' }, 'Review', 'TEAM')
    expect(state.tabs.value.slice(1).map((tab) => tab.label)).toEqual([
      '00112233 · Review',
      '44556677 · Review',
    ])
  })

  it.each([true, false])('pairs a card with a document, compact=%s', async (compact) => {
    const state = workspace()
    state.compact.value = compact
    state.route.value = { ...board, entity: planningWorkItemEntity(item) }
    await nextTick()
    const card = state.active.value
    const link = {
      kind: 'document',
      document: { project: 'demo', path: 'a.md', line: null, suffix: '' },
    } as const
    state.openLink(link)
    const file = state.tabs.value.find((row) => row.kind === 'link')
    expect(file).toBeDefined()
    expect(state.active.value).toBe(compact ? file?.key : card)
    expect(state.side.value).toBe(compact ? card : file?.key)
    state.openLink(link)
    expect(state.tabs.value).toHaveLength(3)
    state.close(file?.key ?? '')
    expect(state.side.value).toBeNull()
    expect(state.active.value).toBe(card)
  })

  it('switches back from a conversation even when the browser address did not move', () => {
    const state = workspace()
    const first = state.active.value
    state.openConversation({ session_id: 'one' }, 'Import')
    state.openConversation({ session_id: 'one' }, 'Import')
    expect(state.tabs.value).toHaveLength(2)
    expect(state.active.value).not.toBe(first)
    state.resume(board)
    expect(state.active.value).toBe(first)
    expect(state.write).not.toHaveBeenCalled()
  })
  it('keeps the original project and draft when a link opens the same task without a project', async () => {
    const state = workspace()
    const narrow: PlatformRoute = {
      ...board,
      entity: planningWorkItemEntity(item),
      scope: { kind: 'space', space_ref, project_ref: { project_id: 'second' } },
    }
    state.route.value = narrow
    await nextTick()
    const key = state.active.value
    const close = vi.fn()
    state.registerCard(key, { dirty: true, selectedId: 'card', close })
    state.openLink({ kind: 'item', item })
    await nextTick()
    expect(state.active.value).not.toBe(key)
    expect(state.tabs.value).toHaveLength(4)
    expect(state.tabs.value.find((row) => row.key === key)).toMatchObject({
      route: narrow,
      dirty: true,
    })
    state.select(key)
    await nextTick()
    state.close(key)
    expect(close).toHaveBeenCalledOnce()
    expect(state.tabs.value).toHaveLength(4)
    state.remove(key)
    expect(state.tabs.value).toHaveLength(3)
  })
  it('returns to the last task instead of an unseen board added for a link', async () => {
    const state = workspace()
    state.route.value = { ...board, entity: planningWorkItemEntity(item) }
    await nextTick()
    const first = state.active.value
    const space = { ...space_ref, space_key: 'NEXT' }
    state.openLink({ kind: 'item', item: { space_ref: space, reference: 'NEXT-1' } })
    await nextTick()
    expect(state.tabs.value).toHaveLength(4)
    state.close(state.active.value)
    await nextTick()
    expect(state.active.value).toBe(first)
    expect(state.route.value.entity).toEqual(planningWorkItemEntity(item))
  })
  it('keeps independent route state for a board on the right, and promotes it when the left tab closes', async () => {
    const state = workspace()
    const first = state.active.value
    state.openConversation({ session_id: 'sample' }, 'Read')
    state.split(first)
    state.updateState(first, { view: 'graph' })
    expect(state.write).not.toHaveBeenCalled()
    state.close(state.active.value)
    expect(state.active.value).toBe(first)
    expect(state.side.value).toBeNull()
    await nextTick()
    expect(state.route.value.state).toEqual({ view: 'graph' })
  })
})
