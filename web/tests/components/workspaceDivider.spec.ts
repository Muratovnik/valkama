import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import WorkspaceDivider from '@/app/components/WorkspaceDivider.vue'
import { landingSize, minimumSize, workspaceGeometry } from '@/app/composables/workspaceGeometry.ts'

const first = { kind: 'group', id: 'notes' } as const
const second = { kind: 'group', id: 'board' } as const
const columns = { kind: 'split', id: 'columns', axis: 'x', first, second } as const
const rows = { ...columns, id: 'rows', axis: 'y' } as const

const box = (w: number, h: number) => workspaceGeometry(first, w, h, new Map()).groups.get('notes')
it('allows a split only along an axis with room for both groups', () => {
  expect(box(732, 80)).toMatchObject({ canSplitX: true, canSplitY: false, height: 80 })
  expect(box(731, 492)).toMatchObject({ canSplitX: false, canSplitY: true })
  expect(box(732, 491)).toMatchObject({ canSplitX: true, canSplitY: false })
})

it('bounds nested dividers by whole subtrees, in workspace coordinates', () => {
  const tree = {
    ...columns,
    id: 'root',
    first: { ...first, id: 'main' },
    second: { ...rows, first: { ...first, id: 'top' }, second: columns },
  }
  expect(minimumSize(tree)).toEqual({ width: 1104, height: 492 })
  const { groups, dividers } = workspaceGeometry(tree, 1212, 612, new Map([['rows', 0.4]]))
  expect(dividers).toMatchObject([
    { id: 'root', minimum: 360, maximum: 468, x: 468, y: 0, width: 12, height: 612 },
    { id: 'rows', x: 480, y: 240, width: 732, height: 12 },
    { id: 'columns', x: 840, y: 252, width: 12, height: 360 },
  ])
  expect(groups.size).toBe(4)
  expect(groups.get('board')).toMatchObject({
    x: 852,
    y: 252,
    width: 360,
    height: 360,
    canSplitX: false,
  })
  expect(groups.get('top')).toMatchObject({
    x: 480,
    y: 0,
    width: 732,
    height: 240,
    canSplitX: true,
  })
})

it('restores preferred proportions after compression to less than the grip', () => {
  const ratios = new Map([['rows', 0.7]])
  const layout = (height: number) => workspaceGeometry(rows, 800, height, ratios)
  expect(layout(612).dividers[0]).toMatchObject({ now: 360, percent: 60 })
  expect(layout(412).groups.get('board')).toMatchObject({ y: 212, height: 200 })
  expect(layout(8).groups.get('board')).toMatchObject({ y: 8, height: 0 })
  expect(layout(1012).dividers[0]).toMatchObject({ now: 700, percent: 70 })
})

it.each([
  [columns, 'vertical', ['ArrowLeft', 'ArrowRight', 'ArrowUp'], 360],
  [rows, 'horizontal', ['ArrowUp', 'ArrowDown', 'ArrowLeft'], 240],
] as const)(
  'steps only along its axis and resets on double click (%s)',
  async (node, orientation, [less, more, other], min) => {
    const divider = workspaceGeometry(node, 1012, 1012, new Map()).dividers[0]
    expect.assert(divider)
    const view = mount(WorkspaceDivider, { props: { divider, controls: 'panel', label: '50%' } })
    const grip = view.get('[role="separator"]')
    expect(grip.attributes()).toMatchObject({
      'aria-controls': 'panel',
      'aria-label': '50%',
      'aria-orientation': orientation,
      'aria-valuemin': String(min),
      'aria-valuemax': String(1000 - min),
      'aria-valuenow': '500',
    })
    for (const key of [other, less, more, 'Home', 'End'])
      await grip.trigger('keydown', { key, shiftKey: true })
    await grip.trigger('dblclick')
    expect(view.emitted('resize')).toEqual([
      [0.484],
      [0.516],
      [min / 1000],
      [(1000 - min) / 1000],
      [0.5],
    ])
  },
)

it.each(['Escape', 'pointercancel', 'lostpointercapture', 'pointerup'])(
  'ends a captured vertical drag on %s',
  async (exit) => {
    const divider = workspaceGeometry(rows, 800, 612, new Map([['rows', 0.7]])).dividers[0]
    expect.assert(divider)
    const view = mount(WorkspaceDivider, { props: { divider, controls: 'panel', label: '60%' } })
    const grip = view.get('[role="separator"]')
    const capture = vi.fn()
    Object.assign(grip.element, {
      setPointerCapture: capture,
      hasPointerCapture: () => true,
      releasePointerCapture: vi.fn(),
    })
    const pointer = { pointerId: 3, button: 0, isPrimary: true }
    await grip.trigger('pointerdown', { ...pointer, clientY: 460 })
    expect(capture).toHaveBeenCalledWith(3)
    await grip.trigger('pointermove', { ...pointer, clientY: 400, pointerId: 7 })
    await grip.trigger('pointermove', { ...pointer, clientY: 400 })
    if (exit === 'Escape') window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    else await grip.trigger(exit, pointer)
    await grip.trigger('pointermove', { ...pointer, clientY: 340 })
    expect(view.emitted('resize')).toEqual(exit === 'pointerup' ? [[0.5]] : [[0.5], [0.7]])
  },
)

it('applies the saved ratio and minimum pane sizes to the preview on either side of the divider', () => {
  const size = { width: 1012, height: 612 }
  const ratios = new Map<'x' | 'y', number>([
    ['x', 0.6],
    ['y', 0.7],
  ])
  expect(landingSize(size, 'left', ratios)).toEqual({ width: '600px' })
  expect(landingSize(size, 'right', ratios)).toEqual({ width: '400px' })
  expect(landingSize(size, 'top', ratios)).toEqual({ height: 'calc(360px - var(--workspace-bar))' })
  expect(landingSize(size, 'bottom', ratios)).toEqual({
    height: 'calc(240px - var(--workspace-bar))',
  })
})
