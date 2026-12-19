import { nextTick } from 'vue'

import { describe, expect, it, vi } from 'vitest'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'

import { board, item, placeRight, workspace } from '../support/workspaceTabs.ts'

for (const from of ['kanban', 'list', 'relation', 'address']) {
  describe(`Opening a task from ${from}`, () => {
    it.each(['closed', 'bottom', 'compact', 'wide'])(
      'keeps the source group and one draft after %s',
      async (layout) => {
        const state = workspace()
        const origin = state.active.value
        const group = state.activeGroup.value
        const route = { ...board, state: { view: from === 'list' ? 'list' : 'kanban' } }
        const target = { ...route, entity: planningWorkItemEntity(item) }
        const other = { ...route, entity: planningWorkItemEntity({ ...item, reference: 'TEAM-9' }) }
        state.openFromWorkspace(origin, other)
        await nextTick()
        const neighbor = state.active.value
        placeRight(state)
        state.select(origin)
        await nextTick()
        if (layout === 'closed') {
          state.close(neighbor)
          await nextTick()
          state.groupAction({ kind: 'join' })
        } else if (layout === 'bottom') {
          state.groupAction({ kind: 'join' })
          state.groupAction({ kind: 'move', key: neighbor, edge: 'bottom', group })
          await nextTick()
        }
        const split = state.layout.value
        state.select(origin)
        await nextTick()
        if (from === 'relation') {
          state.openFromWorkspace(origin, {
            ...route,
            entity: planningWorkItemEntity({ ...item, reference: 'TEAM-10' }),
          })
          await nextTick()
        }
        const source = state.active.value
        const count = state.tabs.value.length
        state.compact.value = true
        if (layout !== 'compact') state.compact.value = false
        const open = async () => {
          if (from === 'address') state.route.value = { ...target }
          else state.openFromWorkspace(source, target)
          await nextTick()
        }
        await open()
        expect(state.activeGroup.value).toBe(group)
        const editor = state.active.value
        expect(state.current.value?.route.entity).toEqual(target.entity)
        const close = vi.fn()
        state.registerCard(editor, { dirty: true, selectedId: 'draft', close })
        if (layout === 'closed') placeRight(state)
        else {
          if (split.kind !== 'split') throw new Error('Expected two groups')
          state.groupAction({ kind: 'move', key: editor, group: split.second.id })
        }
        const destination = state.activeGroup.value
        expect(destination).not.toBe(group)
        state.select(source)
        await nextTick()
        await open()
        expect(state.active.value).toBe(editor)
        expect(state.activeGroup.value).toBe(destination)
        expect(state.card.value?.dirty).toBe(true)
        expect(state.tabs.value).toHaveLength(count + 1)
        expect(close).not.toHaveBeenCalled()
        state.compact.value = false
        expect(state.visibleKeys.value).toEqual([source, editor])
      },
    )
  })
}
