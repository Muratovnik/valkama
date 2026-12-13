import { h, nextTick, ref } from 'vue'

import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import AppWorkspace from '@/app/components/AppWorkspace.vue'

import { createAppI18n } from '@/shared/i18n/index.ts'

const width = ref(0)
vi.mock('@vueuse/core', async (original) => ({
  ...(await original<typeof import('@vueuse/core')>()),
  useElementSize: () => ({ width }),
}))

const tabs = [
  { key: 'note', label: 'Notes', kind: 'card', icon: 'card', dirty: true },
  { key: 'board', label: 'Board', kind: 'module', icon: 'layout-dashboard' },
]

function workspace() {
  width.value = 1012
  return mount(AppWorkspace, {
    attachTo: document.body,
    props: { tabs, active: 'note', side: null as string | null },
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
  await view.get('[aria-label="Show Board on the right"]').trigger('click')
  expect(view.emitted('split')).toEqual([['board']])
  await note.trigger('keydown', { key: 'ArrowRight' })
  expect(view.emitted('select')).toEqual([['board']])
  await view.setProps({ active: 'board' })
  await view.get(selected).trigger('keydown', { key: 'Delete' })
  expect(view.emitted('close')).toEqual([['board']])
  await view.setProps({ active: 'note', tabs: tabs.slice(0, 1) })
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
    await view.setProps({ active: 'board' })
    const control =
      from === 'active tab' ? '[role="tab"][aria-selected="true"]' : '[data-close-tab="board"]'
    const trigger = view.get<HTMLButtonElement>(control)
    trigger.element.focus()
    if (from === 'close button') await trigger.trigger('click')
    // Escape on the tab is handled by the shell. Both paths remove the same entry.
    await view.setProps({ active: 'note', tabs: tabs.slice(0, 1) })
    await nextTick()
    expect(document.activeElement).toBe(source.element)
  },
)

it('uses a pane as an F6 landing only while split and never as a return target', async () => {
  const view = workspace()
  const pane = view.get<HTMLElement>('[data-key="board"]')
  expect(pane.attributes('tabindex')).toBeUndefined()
  await view.setProps({ side: 'board' })
  pane.element.focus()
  expect(document.activeElement).toBe(pane.element)
  const input = view.get<HTMLInputElement>('[aria-label="note"]')
  input.element.focus()
  await view.setProps({ active: 'board', tabs: tabs.slice(1), side: null })
  await nextTick()
  expect(pane.attributes('tabindex')).toBeUndefined()
  expect(document.activeElement).toBe(view.get('[role="tab"][aria-selected="true"]').element)
})

it('preserves both drafts and the adjusted split across swaps, folding and reopening', async () => {
  const view = workspace()
  const note = view.get<HTMLInputElement>('input[aria-label="note"]')
  const board = view.get<HTMLInputElement>('input[aria-label="board"]')
  await note.setValue('keep this edit')
  expect(board.element.disabled).toBe(true)
  await view.setProps({ side: 'board' })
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
  await grip.trigger('keydown', { key: 'Home' })
  expect(grip.attributes('aria-valuenow')).toBe('360')
  await grip.trigger('keydown', { key: 'ArrowRight' })
  expect(grip.attributes('aria-valuenow')).toBe('376')
  await view.get('[aria-label="Swap panes"]').trigger('click')
  expect(view.emitted('swap')).toHaveLength(1)
  await view.setProps({ active: 'board', side: 'note' })
  expect(grip.attributes('aria-controls')).toBe(view.get('[data-key="board"]').attributes('id'))
  note.element.focus()
  width.value = 540
  await nextTick()
  await nextTick()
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
  expect(view.emitted('join')).toHaveLength(1)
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
  await view.setProps({ tabs: tabs.slice(1), active: 'board' })
  await nextTick()
  expect(document.activeElement).toBe(view.get('[role="tab"]').element)
})

it('leaves the final module open even on Delete', async () => {
  const view = workspace()
  const close = '[aria-label="Close Board"]'
  expect(view.find(close).exists()).toBe(true)
  await view.setProps({ active: 'board', tabs: tabs.slice(1) })
  expect(view.find(close).exists()).toBe(false)
  await view.get('[role="tab"]').trigger('keydown', { key: 'Delete' })
  expect(view.emitted('close')).toBeUndefined()
})
