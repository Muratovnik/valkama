import { nextTick } from 'vue'

import { describe, expect, it } from 'vitest'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'

import { board, item, placeRight, workspace } from '../support/workspaceTabs.ts'

describe('workspace groups', () => {
  it('reveals a neighbor without replacing the active tab on a narrow screen', () => {
    const state = workspace()
    const source = state.active.value
    state.openConversation({ session_id: 'sample' }, 'Review')
    const reader = state.active.value
    state.groupAction({ kind: 'beside', key: source })
    expect(state.visibleKeys.value).toEqual([reader, source])
    state.compact.value = true
    expect(state.visibleKeys.value).toEqual([reader])
    expect(state.write).not.toHaveBeenCalled()
  })

  it('applies a split and a move when the router reconstructs the address before settling', async () => {
    const state = workspace()
    const source = state.active.value
    state.write.mockImplementation((next) => {
      state.route.value = { ...next }
    })
    state.openFromWorkspace(source, { ...board, entity: planningWorkItemEntity(item) })
    await nextTick()
    const card = state.active.value
    placeRight(state)
    const to = state.activeGroup.value
    expect(state.visibleKeys.value).toEqual([source, card])
    state.groupAction({ kind: 'move', key: source, group: to })
    await nextTick()
    expect(state.active.value).toBe(source)
    expect(state.visibleKeys.value).toEqual([source])
    expect(state.activeGroup.value).toBe(to)
  })

  it('follows a document reference in the document group without replacing the editor', async () => {
    const state = workspace()
    state.openFromWorkspace(state.active.value, { ...board, entity: planningWorkItemEntity(item) })
    await nextTick()
    const editor = state.active.value
    placeRight(state)
    state.openLink(
      { kind: 'document', document: { project: 'demo', path: 'a.md', line: null, suffix: '' } },
      editor,
    )
    const [file] = state.visibleKeys.value
    const root = state.layout.value
    if (!file || root.kind !== 'split') throw new Error('Expected the reader beside the editor')
    state.groupAction({ kind: 'focus', group: root.first.id })
    state.followReader({
      ...board,
      entity: planningWorkItemEntity({ ...item, reference: 'TEAM-9' }),
    })
    await nextTick()
    expect(state.active.value).not.toBe(editor)
    expect(state.visibleKeys.value).toEqual([state.active.value, editor])
    state.close(state.active.value)
    await nextTick()
    expect(state.visibleKeys.value).toEqual([file, editor])
  })

  it('forgets a refused opening when the same address opens later from history', async () => {
    const state = workspace()
    const address = { ...board, entity: planningWorkItemEntity(item) }
    state.write.mockImplementationOnce((_next, _mode, refuse) => refuse?.())
    state.openFromWorkspace(state.active.value, address)
    await nextTick()
    expect(state.tabs.value).toHaveLength(1)
    state.route.value = { ...address }
    await nextTick()
    expect(state.current.value?.kind).toBe('card')
    expect(state.layout.value.kind).toBe('group')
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
