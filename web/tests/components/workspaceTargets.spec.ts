import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'

import WorkspaceDropTargets from '@/app/components/WorkspaceDropTargets.vue'
import { workspaceTargets } from '@/app/composables/workspaceTargets'

it('draws only the resulting pane, with no labels or surfaces for other edges', async () => {
  const props = { horizontal: true, vertical: true, join: true, active: null }
  const view = mount(WorkspaceDropTargets, { props })
  expect(view.find('div').exists()).toBe(false)
  await view.setProps({ active: 'top', landing: { height: '240px' } })
  expect(view.text()).toBe('')
  expect(view.findAll('[data-workspace-drop]')).toHaveLength(1)
  expect(view.get('[data-workspace-drop]').attributes('data-workspace-drop')).toBe('top')
  expect(view.get<HTMLElement>('[data-workspace-drop]').element.style.height).toBe('240px')
  await view.setProps({ vertical: false, join: false })
  expect(view.find('div').exists()).toBe(false)
})

it('partitions corners and shared boundaries without overlap or gaps', () => {
  const targets = workspaceTargets(true, true, true)
  const at = (x: number, y: number) =>
    targets.filter((area) => area.contains(x, y)).map(({ kind }) => kind)
  expect(at(0, 0)).toEqual(['left'])
  expect(at(25, 0)).toEqual(['top'])
  expect(at(25, 25)).toEqual(['join'])
  expect(at(50, 75)).toEqual(['bottom'])
  expect(at(75, 75)).toEqual(['right'])
  expect(at(100, 50)).toEqual([])
})

it('permits a move into a small group and leaves the source centre neutral', () => {
  const move = workspaceTargets(false, false, true)
  expect(move.map(({ kind }) => kind)).toEqual(['join'])
  expect(move.find((area) => area.contains(5, 5))?.kind).toBe('join')
  const source = workspaceTargets(false, true, false)
  expect(source.find((area) => area.contains(5, 5))?.kind).toBe('top')
  expect(source.find((area) => area.contains(5, 50))).toBeUndefined()
})
