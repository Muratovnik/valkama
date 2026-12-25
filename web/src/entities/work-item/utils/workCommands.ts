import { NAVIGATION_KEYS } from '@/shared/lib/navigationKeys.ts'

/** Titles used by buttons, the view's shortcut guide and the command finder. */
export const WORK_COMMANDS = {
  open: { label: 'workCommands.open', keys: [NAVIGATION_KEYS.open] },
  create: { label: 'workItem.create', keys: ['N'] },
  copyLink: { label: 'workCommands.copyLink', keys: [] },
  find: { label: 'finder.trigger', keys: ['Ctrl+K', '⌘K'] },
  panes: { label: 'workCommands.panes', keys: ['F6', 'Shift+F6'] },
  tabWalk: { label: 'workCommands.tabWalk', keys: ['ArrowLeft', 'ArrowRight'] },
  tabMove: {
    label: 'workCommands.tabMove',
    keys: ['Alt+Shift+ArrowLeft', 'Alt+Shift+ArrowRight'],
  },
  tabClose: { label: 'workCommands.tabClose', keys: ['Delete'] },
  undo: { label: 'workCommands.undo', keys: ['Ctrl+Z', '⌘Z'] },
  readerClose: { label: 'workCommands.readerClose', keys: ['Esc'] },
  referenceCard: { label: 'workCommands.referenceCard', keys: ['Alt+ArrowDown'] },
  railMove: {
    label: 'workCommands.railMove',
    keys: ['Alt+Shift+ArrowUp', 'Alt+Shift+ArrowDown'],
  },
  railWidth: { label: 'workCommands.railWidth', keys: ['ArrowLeft', 'ArrowRight'] },
  railFold: { label: 'workCommands.railFold', keys: ['Enter'] },
  findInList: { label: 'workItem.list.find.region', keys: ['Ctrl+F', '⌘F'] },
  findInConversation: { label: 'transcript.find', keys: ['Ctrl+F', '⌘F'] },
  nextMatch: { label: 'find.next', keys: ['F3'] },
  previousMatch: { label: 'find.previous', keys: ['Shift+F3'] },
  help: { label: 'workCommands.help', keys: ['?'] },
  horizontal: {
    label: 'workCommands.horizontal',
    keys: [NAVIGATION_KEYS.left, NAVIGATION_KEYS.right],
  },
  menu: { label: 'workCommands.menu', keys: ['Shift+F10'] },
  page: { label: 'workCommands.page', keys: [NAVIGATION_KEYS.pageUp, NAVIGATION_KEYS.pageDown] },
  previous: { label: 'workCommands.previous', keys: [NAVIGATION_KEYS.previous] },
  next: { label: 'workCommands.next', keys: [NAVIGATION_KEYS.next] },
  first: { label: 'workCommands.first', keys: [NAVIGATION_KEYS.first] },
  last: { label: 'workCommands.last', keys: [NAVIGATION_KEYS.last] },
} as const

export type WorkCommandId = keyof typeof WORK_COMMANDS

/** Single-character commands are scoped to a focused task, independent of the OS layout. */
export function taskShortcut(event: KeyboardEvent, writable: boolean): 'create' | 'help' | null {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.repeat ||
    event.ctrlKey ||
    event.altKey ||
    event.metaKey
  )
    return null
  const target = event.target
  if (!(target instanceof HTMLElement)) return null
  const onTask =
    target.matches('.tile-open, .list-open, .flow-node-card') ||
    (target.matches('tr[data-reference], td[tabindex]') &&
      target.closest('.work-item-list tbody tr[data-reference]'))
  if (!onTask) return null
  if (
    target.closest(
      'input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=textbox]',
    )
  )
    return null
  if (event.key === WORK_COMMANDS.help.keys[0]) return 'help'
  if (writable && !event.shiftKey && event.code === `Key${WORK_COMMANDS.create.keys[0]}`)
    return 'create'
  return null
}
