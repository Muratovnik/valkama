import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'

import WorkspaceDropTargets from '@/app/components/WorkspaceDropTargets.vue'
import { workspaceTargets } from '@/app/composables/workspaceTargets'

const labels = { left: 'Left', right: 'Right', top: 'Above', bottom: 'Below', join: 'Move here' }

it('reveals all available targets before hover and only previews the selected pane', async () => {
  const view = mount(WorkspaceDropTargets, {
    props: { labels, horizontal: true, vertical: true, join: true, active: null, hintAtTop: false },
  })
  expect(view.findAll('[data-workspace-target]').map((target) => target.text())).toEqual(
    Object.values(labels),
  )
  expect(view.find('[data-workspace-drop]').exists()).toBe(false)
  await view.setProps({ active: 'top' })
  expect(view.get('[data-workspace-drop]').attributes('data-workspace-drop')).toBe('top')
  await view.setProps({ vertical: false, join: false })
  expect(view.findAll('[data-workspace-target]').map((target) => target.text())).toEqual([
    'Left',
    'Right',
  ])
  expect(view.find('[data-workspace-drop]').exists()).toBe(false)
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
