import type { MenuEntry } from '@/shared/ui/menuEntries.ts'

/** The keys that move the focused row of an ordered list, as `aria-keyshortcuts` names them. */
export const ORDER_KEYS = 'Alt+Shift+ArrowUp Alt+Shift+ArrowDown'

/** Which way those keys ask to move the row, or 0 for any other key; the key is then taken. */
export function orderStep(event: KeyboardEvent): -1 | 0 | 1 {
  if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey || event.isComposing)
    return 0
  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return 0
  event.preventDefault()
  return event.key === 'ArrowUp' ? -1 : 1
}

export function listOrderActions(
  index: number,
  total: number,
  options: {
    canReset: boolean
    down: string
    /** Says the keys that move the row, over the actions. */
    note: string
    reset: string
    up: string
    resetIcon?: string
    move: (to: number | null) => void
  },
): MenuEntry[] {
  const { move } = options
  return [
    { key: 'order-keys', kind: 'note', label: options.note },
    {
      key: 'order-up',
      kind: 'action',
      label: options.up,
      icon: 'arrow-up',
      disabled: index === 0,
      select: () => move(index - 1),
    },
    {
      key: 'order-down',
      kind: 'action',
      label: options.down,
      icon: 'arrow-down',
      disabled: index === total - 1,
      select: () => move(index + 1),
    },
    {
      key: 'order-reset',
      kind: 'action',
      label: options.reset,
      icon: options.resetIcon,
      disabled: !options.canReset,
      select: () => move(null),
    },
  ]
}
