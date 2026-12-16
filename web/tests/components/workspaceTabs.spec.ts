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
  const route = ref<PlatformRoute>(board)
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
  it.each([false, true])('opens the card next to its board, compact=%s', async (compact) => {
    const state = workspace()
    state.compact.value = compact
    const source = state.active.value
    state.updateState(source, { view: 'kanban', filter: 'mine' })
    await nextTick()
    const original = state.route.value
    state.openConversation({ session_id: 'another' }, 'Elsewhere')
    state.select(source)
    const target = { ...original, entity: planningWorkItemEntity(item) }
    state.openFromWorkspace(source, target)
    expect(state.active.value).toBe(source)
    await nextTick()
    const card = state.active.value
    expect(state.tabs.value.map((row) => row.label)).toEqual(['TEAM', 'TEAM-8', 'Elsewhere'])
    expect(state.visibleKeys.value).toEqual(compact ? [card] : [source, card])

    expect(state.openCard(source)).toBe(compact ? undefined : 'TEAM-8')
    state.openFromWorkspace(source, target)
    await nextTick()
    expect(state.active.value).toBe(card)
    expect(state.tabs.value).toHaveLength(3)
    state.close(card)
    await nextTick()
    expect(state.current.value?.route).toEqual(original)
    expect(state.visibleKeys.value).toEqual([source])
    expect(state.openCard(source)).toBeUndefined()
  })

  it('keeps the previous draft while following another task from the same board', async () => {
    const state = workspace()
    const source = state.active.value
    state.openFromWorkspace(source, { ...board, entity: planningWorkItemEntity(item) })
    await nextTick()
    const first = state.active.value
    const close = vi.fn()
    state.registerCard(first, { dirty: true, selectedId: 'original', close })
    state.openFromWorkspace(source, {
      ...board,
      entity: planningWorkItemEntity({ ...item, reference: 'TEAM-9' }),
    })
    await nextTick()
    expect(state.openCard(source)).toBe('TEAM-9')
    expect(state.tabs.value).toHaveLength(3)
    expect(close).not.toHaveBeenCalled()
    state.select(first)
    await nextTick()
    expect(state.card.value?.dirty).toBe(true)
    expect(state.openCard(source)).toBe('TEAM-8')
    state.select(source)
    await nextTick()
    expect(state.visibleKeys.value).toEqual([source, first])

    expect(state.openCard(source)).toBe('TEAM-8')
    state.groupAction({ kind: 'swap', group: state.activeGroup.value })
    expect(state.visibleKeys.value).toEqual([first, source])
    expect(state.active.value).toBe(source)
    state.groupAction({ kind: 'join' })
    expect(state.visibleKeys.value).toEqual([source])
    expect(state.openCard(source)).toBeUndefined()
  })

  it('leaves an unrelated pane in place on the way to a card and back', async () => {
    const state = workspace()
    const source = state.active.value
    state.openConversation({ session_id: 'other' }, 'Elsewhere')
    const other = state.active.value
    state.groupAction({ kind: 'move', key: source, group: state.activeGroup.value, edge: 'right' })
    state.select(other)
    state.openFromWorkspace(source, { ...board, entity: planningWorkItemEntity(item) })
    await nextTick()
    expect(state.current.value?.kind).toBe('card')
    expect(state.visibleKeys.value).toEqual([other, state.active.value])

    expect(state.openCard(source)).toBeUndefined()
    state.close(state.active.value)
    await nextTick()
    expect(state.active.value).toBe(source)
    expect(state.visibleKeys.value).toEqual([other, source])
  })

  it('returns from a transcript to its editor in the same pane without exposing its address', async () => {
    const state = workspace()
    const source = state.active.value
    state.openFromWorkspace(source, { ...board, entity: planningWorkItemEntity(item) })
    await nextTick()
    const editor = state.active.value
    const writes = state.write.mock.calls.length
    state.openConversation({ session_id: 'private' }, 'Review', 'TEAM', editor)
    expect(state.tabs.value.map((row) => row.label)).toEqual(['TEAM', 'TEAM-8', 'Review'])
    expect(state.activeSession.value).toBe('private')
    expect(state.visibleKeys.value).toEqual([source, state.active.value])
    expect(state.openCard(source)).toBeUndefined()
    state.close(state.active.value)
    await nextTick()
    expect(state.active.value).toBe(editor)
    expect(state.visibleKeys.value).toEqual([source, editor])
    expect(state.openCard(source)).toBe('TEAM-8')
    expect(state.write).toHaveBeenCalledTimes(writes)
  })

  it('moves tabs without changing the route, current editor or pane positions', () => {
    const state = workspace()
    const source = state.active.value
    state.openConversation({ session_id: 'first' }, 'First')
    state.openConversation({ session_id: 'second' }, 'Second')
    const current = state.active.value
    state.groupAction({ kind: 'move', key: source, group: state.activeGroup.value, edge: 'right' })
    state.select(current)
    state.reorder(current, 0)
    expect(state.tabs.value.map((row) => row.label)).toEqual(['Second', 'TEAM', 'First'])
    state.reorder(current, 2)
    expect(state.tabs.value.map((row) => row.label)).toEqual(['TEAM', 'First', 'Second'])
    expect(state.active.value).toBe(current)
    expect(state.visibleKeys.value).toEqual([current, source])

    expect(state.write).not.toHaveBeenCalled()
  })

  it('marks the board by its full store and space, then marks only the open conversation', () => {
    const state = workspace()
    const first = state.active.value
    expect(state.selectedSpace.value).toEqual(space_ref)
    state.openConversation({ session_id: 'one' }, 'Review', 'TEAM')
    expect(state.activeSession.value).toBe('one')
    expect(state.selectedSpace.value).toBeNull()
    state.select(first)
    expect(state.activeSession.value).toBeNull()
    expect(state.selectedSpace.value).toEqual(space_ref)
  })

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
    state.openConversation({ session_id: 'recent-00112233' }, 'Review', 'TEAM')
    expect(state.tabs.value.slice(1).map((tab) => tab.label)).toEqual([
      '#2 · Review',
      '#3 · Review',
    ])
  })

  it('names boards by space and project and leaves the module name to assistive technology', async () => {
    const state = workspace()
    state.route.value = {
      ...board,
      scope: { kind: 'space', space_ref, project_ref: { project_id: 'pencil' } },
    }
    await nextTick()
    expect(state.tabs.value.map((tab) => tab.label)).toEqual(['TEAM', 'TEAM · pencil'])
    expect(state.tabs.value[0]?.typeName).toBe('Work')
  })

  it.each(['conversation', 'document', 'card'])(
    'returns to the board when the last %s closes',
    async (kind) => {
      const state = workspace()
      const first = state.active.value
      if (kind === 'conversation') state.openConversation({ session_id: 'one' }, 'Review')
      if (kind === 'document')
        state.openLink({
          kind: 'document',
          document: { project: 'demo', path: 'a.md', line: null, suffix: '' },
        })
      if (kind === 'card') {
        state.route.value = { ...board, entity: planningWorkItemEntity(item) }
        await nextTick()
      }
      const reader = state.active.value
      expect(reader).not.toBe(first)
      state.close(first)
      expect(state.active.value).toBe(reader)
      expect(state.write).not.toHaveBeenCalled()
      state.close(reader)
      await nextTick()
      expect(state.tabs.value).toHaveLength(1)
      expect(state.current.value).toMatchObject({ kind: 'module', route: board })
    },
  )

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
    expect(state.visibleKeys.value).toEqual(compact ? [file?.key] : [card, file?.key])
    state.openLink(link)
    expect(state.tabs.value).toHaveLength(3)
    state.close(file?.key ?? '')
    expect(state.visibleKeys.value).toEqual([card])
    expect(state.active.value).toBe(card)
  })

  it.each([false, true])(
    'returns to the card that opened a document beside its board, compact=%s',
    async (compact) => {
      const state = workspace()
      state.compact.value = compact
      const origin = state.active.value
      state.openFromWorkspace(origin, { ...board, entity: planningWorkItemEntity(item) })
      await nextTick()
      const editor = state.active.value
      expect(state.visibleKeys.value).toEqual(compact ? [editor] : [origin, editor])
      if (!compact) {
        state.select(origin)
        await nextTick()
        expect(state.visibleKeys.value).toEqual([origin, editor])
      }
      state.openLink(
        { kind: 'document', document: { project: 'demo', path: 'a.md', line: null, suffix: '' } },
        editor,
      )
      await nextTick()
      const file = state.tabs.value.find((row) => row.kind === 'link')
      expect(file).toBeDefined()
      expect(state.active.value).toBe(compact ? file?.key : editor)
      expect(state.visibleKeys.value).toEqual(compact ? [file?.key] : [file?.key, editor])
      state.close(file?.key ?? '')
      await nextTick()
      expect(state.active.value).toBe(editor)
      expect(state.route.value.entity).toEqual(planningWorkItemEntity(item))
    },
  )

  it('restores a card displaced by a reference in the same pane', async () => {
    const state = workspace()
    const origin = state.active.value
    state.openFromWorkspace(origin, { ...board, entity: planningWorkItemEntity(item) })
    await nextTick()
    const editor = state.active.value
    state.openFromWorkspace(editor, {
      ...board,
      entity: planningWorkItemEntity({ ...item, reference: 'TEAM-9' }),
    })
    await nextTick()
    expect(state.active.value).not.toBe(editor)
    expect(state.visibleKeys.value).toEqual([origin, state.active.value])
    state.close(state.active.value)
    await nextTick()
    expect(state.active.value).toBe(editor)
    expect(state.visibleKeys.value).toEqual([origin, editor])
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
    const reader = state.active.value
    state.groupAction({ kind: 'move', key: first, group: state.activeGroup.value, edge: 'right' })
    state.select(reader)
    state.updateState(first, { view: 'graph' })
    expect(state.write).not.toHaveBeenCalled()
    state.close(state.active.value)
    expect(state.active.value).toBe(first)
    expect(state.visibleKeys.value).toEqual([first])
    await nextTick()
    expect(state.route.value.state).toEqual({ view: 'graph' })
  })

  it('keeps three independent groups on resize, tab move and explicit group close', () => {
    const state = workspace()
    const left = state.activeGroup.value
    const source = state.active.value
    state.openConversation({ session_id: 'one' }, 'One')
    const one = state.active.value
    state.groupAction({ kind: 'move', key: one, group: left, edge: 'right' })
    const right = state.activeGroup.value
    state.openConversation({ session_id: 'two' }, 'Two')
    const two = state.active.value
    state.groupAction({ kind: 'move', key: two, group: right, edge: 'top' })
    const top = state.activeGroup.value
    expect(state.visibleKeys.value).toEqual([source, two, one])
    state.compact.value = true
    state.select(one)
    expect(state.visibleKeys.value).toEqual([one])
    state.compact.value = false
    expect(state.visibleKeys.value).toEqual([source, two, one])
    state.groupAction({ kind: 'move', key: one, group: top, index: 0 })
    expect(state.layout.value).toMatchObject({
      axis: 'x',
      first: { id: left, keys: [source] },
      second: {
        axis: 'y',
        first: { id: top, keys: [one, two], selected: one },
        second: { id: right, keys: [], selected: null },
      },
    })
    state.groupAction({ kind: 'focus', group: right })
    expect(state.active.value).toBe(one)
    state.openConversation({ session_id: 'three' }, 'Three')
    expect(state.visibleKeys.value).toEqual([source, one, state.active.value])
    state.close(state.active.value)
    expect(state.layout.value).toMatchObject({
      second: { second: { id: right, keys: [], selected: null } },
    })
    state.groupAction({ kind: 'focus', group: left })
    expect(state.active.value).toBe(one)
    state.groupAction({ kind: 'close', group: right })
    expect(state.layout.value).toMatchObject({
      first: { id: left },
      second: { id: top, keys: [one, two] },
    })
    state.groupAction({ kind: 'close', group: top })
    expect(state.layout.value).toMatchObject({ id: left, keys: [source, one, two], selected: one })
    expect(state.write).not.toHaveBeenCalled()
  })
})
