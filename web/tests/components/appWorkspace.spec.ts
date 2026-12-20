import { h, nextTick, ref } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import AppWorkspace from '@/app/components/AppWorkspace.vue'
import type { WorkspaceLayout } from '@/app/composables/workspaceGroups.ts'

import { createAppI18n } from '@/shared/i18n/index.ts'

const width = ref(0)
vi.mock('@vueuse/core', async (original) => ({
  ...(await original<typeof import('@vueuse/core')>()),
  useElementSize: () => ({ width, height: ref(560) }),
  useWindowSize: () => ({ width }),
}))

const tabs = [
  { key: 'note', label: 'Notes', kind: 'card', icon: 'card', dirty: true },
  { key: 'board', label: 'Board', kind: 'module', icon: 'layout-dashboard' },
]

const leaf = (id: string, selected: string, keys = [selected]): WorkspaceLayout => ({
  id,
  kind: 'group',
  selected,
  keys,
})
const together = (selected = 'note', keys = tabs.map((tab) => tab.key)) => leaf('a', selected, keys)
const pair = (first = 'note', second = 'board', keys = [first]): WorkspaceLayout => ({
  id: 's',
  axis: 'x',
  kind: 'split',
  first: leaf('a', first, keys),
  second: leaf('b', second),
})

function workspace() {
  width.value = 1012
  return mount(AppWorkspace, {
    attachTo: document.body,
    props: { tabs, active: 'note', layout: together(), activeGroup: 'a', prepareCompact: vi.fn() },
    slots: {
      default: ({ tab, visible }: { tab: { key: string }; visible: boolean }) =>
        h('input', { 'aria-label': tab.key, 'disabled': !visible }),
    },
    global: { plugins: [createAppI18n('en')] },
  })
}

it('opens a neighbor without replacing the active tab and returns keyboard focus after closing', async () => {
  const view = workspace()
  const selected = '[role="tab"][aria-selected="true"]'
  const note = view.get(selected)
  expect(note.text()).toContain('Unsaved changes')
  expect(view.get('[role="tabpanel"]').attributes('id')).toBe(note.attributes('aria-controls'))
  await view.get('[aria-label="Arrange the selected tab"]').trigger('click')
  const show = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
    (entry) => entry.textContent?.includes('Show Board on the right'),
  )
  if (!show) throw new Error('Missing neighbor action')
  show.click()
  await nextTick()
  expect(view.emitted('group')).toContainEqual([{ kind: 'beside', key: 'board' }])
  await note.trigger('keydown', { key: 'ArrowRight' })
  expect(view.emitted('select')).toEqual([['board']])
  await view.setProps({ active: 'board', layout: together('board') })
  await view.get(selected).trigger('keydown', { key: 'Delete' })
  expect(view.emitted('close')).toEqual([['board']])
  await view.setProps({
    active: 'note',
    tabs: tabs.slice(0, 1),
    layout: together('note', ['note']),
  })
  await nextTick()
  expect(document.activeElement).toBe(view.get(selected).element)
})

it.each(['close button', 'active tab'])(
  'returns from the %s to the control that opened the reader',
  async (from) => {
    const view = workspace()
    await nextTick()
    const source = view.get<HTMLInputElement>('[aria-label="note"]')
    source.element.focus()
    await view.setProps({ active: 'board', layout: together('board') })
    const control =
      from === 'active tab' ? '[role="tab"][aria-selected="true"]' : '[data-close-tab="board"]'
    const trigger = view.get<HTMLButtonElement>(control)
    trigger.element.focus()
    if (from === 'close button') await trigger.trigger('click')
    // Escape on the tab is handled by the shell. Both paths remove the same entry.
    await view.setProps({
      active: 'note',
      tabs: tabs.slice(0, 1),
      layout: together('note', ['note']),
    })
    await nextTick()
    expect(document.activeElement).toBe(source.element)
  },
)

it('uses a pane as an F6 landing only while split and never as a return target', async () => {
  const view = workspace()
  const pane = view.get<HTMLElement>('[data-key="board"]')
  expect(pane.attributes('tabindex')).toBeUndefined()
  await view.setProps({ layout: pair() })
  pane.element.focus()
  expect(document.activeElement).toBe(pane.element)
  const input = view.get<HTMLInputElement>('[aria-label="note"]')
  input.element.focus()
  await view.setProps({
    active: 'board',
    tabs: tabs.slice(1),
    layout: together('board', ['board']),
  })
  await nextTick()
  expect(pane.attributes('tabindex')).toBeUndefined()
  expect(document.activeElement).toBe(view.get('[role="tab"][aria-selected="true"]').element)
})

it('walks every panel with F6 in both directions', async () => {
  const view = workspace()
  await view.setProps({
    tabs: [...tabs, { key: 'other', label: 'Other', kind: 'module', icon: 'layout-dashboard' }],
    layout: {
      kind: 'split',
      axis: 'y',
      id: 'rows',
      first: pair(),
      second: leaf('third', 'other'),
    },
  })
  const note = view.get<HTMLInputElement>('input[aria-label="note"]')
  const board = view.get<HTMLElement>('[data-key="board"]')
  const third = view.get<HTMLElement>('[data-key="other"]')
  note.element.focus()
  await note.trigger('keydown', { key: 'F6' })
  expect(document.activeElement).toBe(board.element)
  await board.trigger('keydown', { key: 'F6' })
  expect(document.activeElement).toBe(third.element)
  await third.trigger('keydown', { key: 'F6' })
  expect(document.activeElement).toBe(note.element)
  await note.trigger('keydown', { key: 'F6', shiftKey: true })
  expect(document.activeElement).toBe(third.element)
  expect(view.emitted('group')).toContainEqual([{ kind: 'focus', group: 'third' }])
})

it('preserves both drafts and the adjusted split across swaps, folding and reopening', async () => {
  const view = workspace()
  const note = view.get<HTMLInputElement>('input[aria-label="note"]')
  const board = view.get<HTMLInputElement>('input[aria-label="board"]')
  await note.setValue('keep this edit')
  expect(board.element.disabled).toBe(true)
  await view.setProps({ layout: pair() })
  expect(board.element.disabled).toBe(false)
  await board.setValue('another edit')
  const grip = view.get('[role="separator"]')
  expect(grip.attributes('aria-valuenow')).toBe('500')
  const handle = grip.element
  const capture = vi.fn()
  Object.assign(handle, { setPointerCapture: capture, hasPointerCapture: (id: number) => id === 4 })
  const pointer = { pointerId: 4, isPrimary: true, button: 0 }
  await grip.trigger('pointerdown', { ...pointer, clientX: 720 })
  expect(capture).toHaveBeenCalledWith(4)
  await grip.trigger('pointermove', { ...pointer, clientX: 774 })
  expect(grip.attributes('aria-valuenow')).toBe('554')
  await grip.trigger('pointerup', { ...pointer, clientX: 774 })
  await grip.trigger('keydown', { key: 'Home' })
  expect(grip.attributes('aria-valuenow')).toBe('360')
  await grip.trigger('keydown', { key: 'ArrowRight' })
  expect(grip.attributes('aria-valuenow')).toBe('376')
  await view.get('[aria-label="Swap panes"]').trigger('click')
  expect(view.emitted('group')).toContainEqual([{ kind: 'swap', group: 'b' }])
  let prepared: string | undefined
  await view.setProps({
    active: 'board',
    layout: pair('board', 'note'),
    prepareCompact: (focused) => {
      prepared = focused()
      return Promise.resolve()
    },
  })
  expect(grip.attributes('aria-controls')).toBe(view.get('[data-key="board"]').attributes('id'))
  note.element.focus()
  width.value = 540
  await flushPromises()
  // The host can decline the address change. Leave the keyboard on a visible tab in that case.
  expect(prepared).toBe('note')
  expect(document.activeElement).toBe(view.get('[role="tab"][aria-selected="true"]').element)
  expect(view.find('[role="separator"]').exists()).toBe(false)
  expect(note.element.disabled).toBe(true)
  expect(board.element.disabled).toBe(false)
  width.value = 1012
  await nextTick()
  expect(view.emitted('compact')).toEqual([[false], [true], [false]])
  expect(view.get('[role="separator"]').attributes('aria-valuenow')).toBe('376')
  expect(view.get('input[aria-label="note"]').element).toBe(note.element)
  expect(note.element.value).toBe('keep this edit')
  expect(view.get<HTMLInputElement>('input[aria-label="board"]').element.value).toBe('another edit')
  await view.get('[aria-label="Show one pane"]').trigger('click')
  expect(view.emitted('group')).toContainEqual([{ kind: 'join' }])
  await view.setProps({ layout: together('board') })
  await view.setProps({ layout: { ...pair(), id: 'new-root' } })
  expect(view.get('[role="separator"]').attributes('aria-valuenow')).toBe('376')
})

it('keeps focus and Delete on the tab moved in a different group from the address', async () => {
  const view = workspace()
  const extra = { key: 'other', label: 'Other', kind: 'module', icon: 'layout-dashboard' }
  await view.setProps({
    tabs: [...tabs, extra],
    layout: pair('note', 'board', ['note', 'other']),
    activeGroup: 'b',
    active: 'board',
  })
  const note = () =>
    view.get<HTMLButtonElement>('[data-workspace-tabs][data-group="a"] [aria-selected="true"]')
  expect(view.find('[data-group="b"] .workspace-current').exists()).toBe(true)
  expect(view.find('[data-group="a"] .workspace-current').exists()).toBe(false)
  note().element.focus()
  await note().trigger('keydown', { key: 'ArrowRight', altKey: true, shiftKey: true })
  expect(view.emitted('group')).toContainEqual([
    { kind: 'move', group: 'a', key: 'note', index: 1 },
  ])
  await view.setProps({ layout: pair('note', 'board', ['other', 'note']) })
  await nextTick()
  expect(document.activeElement).toBe(note().element)
  await note().trigger('keydown', { key: 'Delete' })
  expect(view.emitted('close')).toEqual([['note']])
  expect(view.emitted('select')).toBeUndefined()
})

it('closes a background tab directly and lets the last editor close', async () => {
  const view = workspace()
  const closeBoard = view.get<HTMLButtonElement>('[aria-label="Close Board"]')
  closeBoard.element.focus()
  await closeBoard.trigger('click')
  expect(view.emitted('close')).toEqual([['board']])
  expect(view.emitted('select')).toBeUndefined()
  await view.setProps({ tabs: tabs.slice(0, 1) })
  await nextTick()
  expect(document.activeElement).toBe(view.get('[role="tab"]').element)
  await view.get('[aria-label="Close Notes"]').trigger('click')
  expect(view.emitted('close')).toEqual([['board'], ['note']])
  await view.setProps({ tabs: [], active: '' })
  await view.setProps({
    tabs: tabs.slice(1),
    active: 'board',
    layout: together('board', ['board']),
  })
  await nextTick()
  expect(document.activeElement).toBe(view.get('[role="tab"]').element)
})

it('leaves the final module open even on Delete', async () => {
  const view = workspace()
  const close = '[aria-label="Close Board"]'
  expect(view.find(close).exists()).toBe(true)
  await view.setProps({
    active: 'board',
    tabs: tabs.slice(1),
    layout: together('board', ['board']),
  })
  expect(view.find(close).exists()).toBe(false)
  await view.get('[role="tab"]').trigger('keydown', { key: 'Delete' })
  expect(view.emitted('close')).toBeUndefined()
})

it('keeps the active pane distinct from physical placement and a hidden reader', async () => {
  const view = workspace()
  await view.setProps({ activeGroup: 'b', layout: pair('board', 'note') })
  const owner = () => view.get('[data-workspace-active="true"]').attributes('data-key')
  expect(owner()).toBe('note')
  expect(view.get('[data-workspace-side="left"]').attributes('data-key')).toBe('board')
  expect(view.get('[role="separator"]').attributes('aria-controls')).toBe(
    view.get('[data-key="board"]').attributes('id'),
  )
  view.get<HTMLInputElement>('input[aria-label="board"]').element.focus()
  await nextTick()
  expect(owner()).toBe('board')
  await view.get('[data-key="note"]').trigger('pointerdown')
  expect(owner()).toBe('note')
  await view.get('[data-key="board"]').trigger('pointerdown')
  await view.setProps({ layout: together(), activeGroup: 'a' })
  expect(owner()).toBe('note')
  expect(view.find('[data-workspace-side="right"]').exists()).toBe(false)
})

async function gesture() {
  const view = workspace()
  await nextTick()
  const pointer = { pointerId: 7, isPrimary: true, button: 0 }
  const [note, board] = view.findAll<HTMLButtonElement>('[role="tab"]')
  if (!note || !board) throw new Error('Both workspace tabs must be present')
  Object.assign(board.element, {
    setPointerCapture: vi.fn(),
    hasPointerCapture: () => true,
    releasePointerCapture: vi.fn(),
  })
  const rect = (element: Element, box: DOMRect) =>
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(box)
  rect(view.get('[data-choice-strip]').element, new DOMRect(50, 0, 900, 40))
  rect(view.get('[data-workspace-tabs]').element, new DOMRect(50, 0, 1000, 40))
  rect(view.get('[data-workspace-zone]').element, new DOMRect(50, 40, 1000, 520))
  rect(note.element, new DOMRect(50, 0, 120, 40))
  rect(board.element, new DOMRect(170, 0, 120, 40))
  const send = (type: string, clientX: number, clientY: number) =>
    board.trigger(type, { ...pointer, clientX, clientY })
  const start = () => send('pointerdown', 225, 15)
  const move = (x: number, y: number) => send('pointermove', x, y)
  const release = (x: number, y: number) => send('pointerup', x, y)
  const target = () => view.find('[data-workspace-drop]').attributes('data-workspace-drop')
  await start()
  return { view, board, start, move, release, target }
}

it('carries only the pressed tab even between targets, and drops the copy on cancellation', async () => {
  const { view, board, move, release } = await gesture()
  const ghost = () => view.find('[data-workspace-ghost]')
  await move(223, 17)
  expect(ghost().exists()).toBe(false)
  await move(560, 232)
  expect(view.find('[data-workspace-drop]').exists()).toBe(false)
  expect(view.get('[data-workspace-zone]').element.childElementCount).toBe(0)
  expect(ghost().attributes('data-workspace-ghost')).toBe('board')
  expect(ghost().text()).toContain('Board')
  expect(ghost().attributes('aria-hidden')).toBe('true')
  expect(view.findAll('[role="tab"]')).toHaveLength(2)
  await board.trigger('pointercancel', { pointerId: 8 })
  expect(ghost().exists()).toBe(true)
  await board.trigger('pointercancel', { pointerId: 7 })
  expect(ghost().exists()).toBe(false)
  await release(66, 120)
  expect(view.emitted('group')).toBeUndefined()
})

it.each(['lostpointercapture', 'blur'])('removes the carried tab on %s', async (event) => {
  const { view, board, move, release } = await gesture()
  await move(66, 120)
  expect(view.find('[data-workspace-ghost]').exists()).toBe(true)
  if (event === 'blur') window.dispatchEvent(new Event('blur'))
  else board.element.dispatchEvent(new PointerEvent(event, { bubbles: true, pointerId: 7 }))
  await nextTick()
  expect(view.find('[data-workspace-ghost]').exists()).toBe(false)
  await release(66, 120)
  expect(view.emitted('group')).toBeUndefined()
})

it('previews only deliberate drops, cancels on Escape and swallows the release click', async () => {
  const { view, board, start, move, release, target } = await gesture()
  board.element.focus()
  await move(220, 18)
  expect(view.find('[data-workspace-drop]').exists()).toBe(false)
  await board.trigger('keydown', { key: 'Delete' })
  await board.trigger('keydown', { key: 'ArrowRight', altKey: true, shiftKey: true })
  expect(view.emitted('close')).toBeUndefined()
  expect(view.emitted('reorder')).toBeUndefined()
  await move(224, 39)
  expect(view.get('[data-workspace-zone]').element.childElementCount).toBe(0)
  expect(view.find('[data-workspace-drop]').exists()).toBe(false)
  await move(66, 120)
  expect(target()).toBe('left')
  expect(view.emitted('group')).toBeUndefined()
  await board.trigger('keydown', { key: 'Escape' })
  await release(66, 120)
  await board.trigger('click', { detail: 1 })
  expect(document.activeElement).toBe(view.get('[role="tab"][aria-selected="true"]').element)
  expect(view.find('[data-workspace-drop]').exists()).toBe(false)
  expect(view.emitted('select')).toBeUndefined()
  expect(view.emitted('group')).toBeUndefined()
  await start()
  await release(221, 15)
  await board.trigger('click', { detail: 1 })
  expect(view.emitted('select')).toEqual([['board']])
})

it.each([
  ['left', 299, 234],
  ['right', 800, 232],
  ['top', 550, 169],
  ['bottom', 550, 430],
] as const)('drops at the %s edge of the intended group', async (edge, x, y) => {
  const { view, move, release, target } = await gesture()
  await move(x, y)
  expect(target()).toBe(edge)
  await move(Math.max(300, Math.min(x, 799)), Math.max(170, Math.min(y, 429)))
  expect(view.find('[data-workspace-drop]').exists()).toBe(false)
  await move(x, y)
  expect(target()).toBe(edge)
  await release(x, y)
  expect(view.emitted('group')).toEqual([[{ kind: 'move', key: 'board', group: 'a', edge }]])
})

it('keeps the final workspace and hides actions without a destination', async () => {
  const view = workspace()
  await view.setProps({ tabs: tabs.slice(1), active: 'board', layout: leaf('a', 'board') })
  expect(view.findAll('[data-workspace-tabs]')).toHaveLength(1)
  await view.get('[role="tab"]').trigger('keydown', { key: 'Delete' })
  expect(view.emitted('close')).toBeUndefined()
  expect(view.find('[aria-label="Arrange the selected tab"]').exists()).toBe(false)
})

it('reorders without needing space for a second pane and keeps the ordinary arrow keys', async () => {
  const { view, move, release, target } = await gesture()
  width.value = 550
  await nextTick()
  await move(1000, 122)
  expect(view.find('[data-workspace-drop]').exists()).toBe(false)
  await move(94, 15)
  expect(target()).toBe('order')
  const slot = view.get<HTMLElement>('[data-workspace-drop]').element
  expect(slot.style.left).toBe('50px')
  expect(slot.style.width).toBe('120px')
  await release(94, 15)
  expect(view.emitted('group')).toEqual([[{ kind: 'move', group: 'a', key: 'board', index: 0 }]])
  const tab = view.get('[role="tab"][aria-selected="true"]')
  await tab.trigger('keydown', { key: 'ArrowRight', altKey: true, shiftKey: true })
  expect(view.emitted('group')).toContainEqual([
    { kind: 'move', group: 'a', key: 'note', index: 1 },
  ])
  expect(view.emitted('select')).toBeUndefined()
  await tab.trigger('keydown', { key: 'ArrowRight' })
  expect(view.emitted('select')).toEqual([['board']])
})
