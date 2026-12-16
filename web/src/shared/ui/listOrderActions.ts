import type { MenuEntry } from '@/shared/ui/menuEntries.ts'

export function listOrderActions(
  index: number,
  total: number,
  options: {
    canReset: boolean
    down: string
    reset: string
    up: string
    resetIcon?: string
    move: (to: number | null) => void
  },
): MenuEntry[] {
  const { move } = options
  return [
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
