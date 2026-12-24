import { nextTick } from 'vue'

import { describe, expect, it, vi } from 'vitest'

import { workspaceLabelParts } from '@/app/composables/workspaceEntry.ts'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'

import { board, item, placeRight, space_ref, workspace } from '../support/workspaceTabs.ts'

const to = (reference: string) => ({
  ...board,
  entity: planningWorkItemEntity({ ...item, reference }),
})

describe('workspace destinations', () => {
  it.each([false, true])(
    'keeps the card with its board until explicitly split, compact=%s',
    async (compact) => {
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
      expect(state.layout.value.kind).toBe('group')
      expect(state.visibleKeys.value).toEqual([card])
      placeRight(state)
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
    },
  )

  it('keeps the previous draft while following another task from the same board', async () => {
    const state = workspace()
    const source = state.active.value
    state.openFromWorkspace(source, { ...board, entity: planningWorkItemEntity(item) })
    await nextTick()
    const first = state.active.value
    placeRight(state)
    const close = vi.fn()
    state.registerCard(first, { dirty: true, selectedId: 'original', close })
    state.openFromWorkspace(source, {
      ...board,
      entity: planningWorkItemEntity({ ...item, reference: 'TEAM-9' }),
    })
    await nextTick()
    const second = state.active.value
    expect(state.visibleKeys.value).toEqual([second, first])
    expect(state.openCard(source)).toBeUndefined()
    state.close(second)
    await nextTick()
    expect(state.active.value).toBe(source)
    expect(state.tabs.value).toHaveLength(2)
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

  it('reads cards on in one tab and leads back to their board', async () => {
    const state = workspace()
    const source = state.active.value
    const labels = () => state.tabs.value.map((row) => row.label)
    state.openFromWorkspace(source, to('TEAM-8'))
    await nextTick()
    const card = state.active.value
    state.openConversation({ session_id: 'other' }, 'Elsewhere')
    state.select(card)
    await nextTick()
    state.turnCard(card, to('TEAM-9'))
    await nextTick()
    expect(labels()).toEqual(['TEAM', 'TEAM-9', 'Elsewhere'])
    expect(state.active.value).toBe(card)

    state.turnCard(card)
    await nextTick()
    expect(labels()).toEqual(['TEAM', 'Elsewhere'])
    expect(state.active.value).toBe(source)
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
    placeRight(state)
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

  it.each([
    ['Review project · Launch', 'Review project · Archive', 'Launch'],
    ['12457244 · Review project notes', '12457245 · Review project plans', 'notes'],
    ['Plan for a release today', 'Plan for a release soon', 'today'],
    ['TEAM · …123456', 'TEAM · …123457', '…123456'],
  ])('keeps the distinguishing words of %s alongside its beginning', (label, other, end) => {
    const parts = workspaceLabelParts(label, [{ label }, { label: other }])
    expect(parts).toEqual([label.slice(0, -end.length), end])
  })

  it('calls a conversation what its session goes by now, whatever opened it', () => {
    const state = workspace()
    state.openTranscript({ client: 'codex', session_id: '01a29a4e-67c5-7000-8000-000000000001' })
    const [opened] = state.tabs.value.slice(-1)
    const label = () => state.tabs.value.at(-1)?.label
    state.nameConversation(opened.key, 'Conversation', false)
    expect(label()).toBe('Conversation')
    state.nameConversation(opened.key, 'Build the demo', true)
    expect(label()).toBe('Build the demo')
    // Nothing knows its name any more: the tab keeps the one it had.
    state.nameConversation(opened.key, 'Conversation', false)
    expect(label()).toBe('Build the demo')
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
    state.openTranscript(first)
    expect(labels()).toEqual(['TEAM · Release', 'SIDE · Release'])
    state.openTranscript({ ...first, sessionTitle: 'Triage' })
    expect(labels()).toEqual(['Triage', 'Release'])
  })

  it('distinguishes retained names when the live row has been replaced in the same space', () => {
    const state = workspace()
    state.openConversation({ session_id: 'history-00112233' }, 'Review', 'TEAM')
    state.openConversation({ session_id: 'recent-00112233' }, 'Review', 'TEAM')
    expect(state.tabs.value.slice(1).map((tab) => tab.label)).toEqual([
      'histor…2233 · Review',
      'recent…2233 · Review',
    ])
  })

  it('keeps repeated board keys tied to their stores after moving a tab', async () => {
    const state = workspace()
    const second = { ...space_ref, data_scope_id: `${space_ref.data_scope_id.slice(0, -1)}8` }
    state.route.value = { ...board, scope: { kind: 'space', space_ref: second } }
    await nextTick()
    const labels = () => state.tabs.value.map((tab) => tab.label)
    expect(labels()).toEqual(['TEAM · …7a36e9', 'TEAM · …7a36e8'])
    state.reorder(state.active.value, 0)
    expect(labels()).toEqual(['TEAM · …7a36e8', 'TEAM · …7a36e9'])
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
      placeRight(state)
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
    placeRight(state)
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
})
